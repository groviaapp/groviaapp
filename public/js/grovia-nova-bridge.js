(function () {
    'use strict';

    // 1. CSRF helper (global XHR patch in _head.ejs injects X-CSRF-Token once; avoid duplicate header concatenation)
    function getCsrfToken() {
        var meta = document.querySelector('meta[name="csrf-token"]');
        return (meta && meta.getAttribute('content')) || window.__GROVIA_CSRF__ || '';
    }

    // 1b. Safety net for FlyonUI carousels (right sidebar & promoted strips) so skeletons never stay stuck
    function ensureCarouselsVisible() {
        try {
            if (window.HSStaticMethods && typeof window.HSStaticMethods.autoInit === 'function') {
                window.HSStaticMethods.autoInit(['carousel']);
            }
        } catch (e) {}
        setTimeout(function () {
            document.querySelectorAll('[data-carousel] .carousel-body.opacity-0').forEach(function (body) {
                var slides = body.querySelectorAll('.carousel-slide');
                if (slides.length > 0) {
                    body.classList.remove('opacity-0');
                }
            });
        }, 1100);
    }

    // 2. Sync PWA solid opaque status bar & theme-color meta with Nova light/dark mode
    function syncStatusBarTheme() {
        var html = document.documentElement;
        var themeAttr = html.getAttribute('data-theme') || '';
        var isDark = html.classList.contains('dark') || /dark/i.test(themeAttr);
        var color = isDark ? '#0f0f10' : '#ffffff';
        var meta = document.getElementById('pwaThemeColorMeta') || document.querySelector('meta[name="theme-color"]');
        if (meta) meta.setAttribute('content', color);
        var shield = document.querySelector('.pwa-status-bar-shield');
        if (shield) shield.style.background = color;
    }

    // 3. Enforce data-saver preload="metadata" on feed videos while allowing active players/reels/lightbox to play smoothly
    function enforceVideoDataSaver() {
        document.querySelectorAll('video').forEach(function (vid) {
            if (vid.hasAttribute('data-grovia-preload-ok')) return;
            if (vid.closest('.reel, .reels-player, .lightbox, .lightbox-video-stage, #movie-player, .plyr, .js_reels-stage')) return;
            if (vid.classList.contains('js_video-plyr') || vid.classList.contains('js_reel-video') || vid.classList.contains('lightbox-plyr')) return;
            if (!vid.getAttribute('preload') || vid.preload === 'auto') {
                vid.setAttribute('preload', 'metadata');
            }
        });
    }

    // 4. Enable horizontal mouse-wheel scrolling on stories & horizontal strips
    function bindHorizontalWheelScroll() {
        document.querySelectorAll('[data-horizontal-scroll], .stories-wrapper, .overflow-x-auto').forEach(function (el) {
            if (el.__groviaWheelBound) return;
            el.__groviaWheelBound = true;
            el.addEventListener('wheel', function (ev) {
                if (Math.abs(ev.deltaY) > Math.abs(ev.deltaX) && el.scrollWidth > el.clientWidth) {
                    el.scrollLeft += ev.deltaY;
                    ev.preventDefault();
                }
            }, { passive: false });
        });
    }

    // 5. Connect Pusher Channels for real-time Vercel serverless chat, notifications & WebRTC calls
    function initPusherRealtime() {
        var cfg = window.__PUSHER_CONFIG__;
        var uidMeta = document.querySelector('meta[name="current-user-id"]');
        var currentUserId = uidMeta ? uidMeta.getAttribute('content') : '';
        if (!cfg || !cfg.enabled || !cfg.key || !currentUserId || typeof window.Pusher === 'undefined') return;
        if (window.__groviaPusher) return;

        try {
            var pusher = new window.Pusher(cfg.key, {
                cluster: cfg.cluster || 'mt1',
                forceTLS: true,
                channelAuthorization: {
                    endpoint: '/pusher/auth',
                    headers: { 'X-CSRF-Token': getCsrfToken() },
                },
            });
            window.__groviaPusher = pusher;
            var userChannel = pusher.subscribe('private-user-' + currentUserId);
            userChannel.bind('message:notify', function (data) {
                document.dispatchEvent(new CustomEvent('grovia:message', { detail: data }));
            });
            userChannel.bind('call:incoming', function (data) {
                document.dispatchEvent(new CustomEvent('grovia:call:incoming', { detail: data }));
            });
            userChannel.bind('call:answered', function (data) {
                document.dispatchEvent(new CustomEvent('grovia:call:answered', { detail: data }));
            });
            userChannel.bind('call:signal', function (data) {
                document.dispatchEvent(new CustomEvent('grovia:call:signal', { detail: data }));
            });
            userChannel.bind('call:ended', function (data) {
                document.dispatchEvent(new CustomEvent('grovia:call:ended', { detail: data }));
            });
        } catch (err) {
            console.warn('[Grovia Pusher]', err && err.message);
        }
    }

    // 6. Register Grovia cache-first PWA service worker
    function registerServiceWorker() {
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(function () {});
        }
    }

    // 7. Silent geolocation update (optional, respects browser permission, never intrusive)
    function syncGeoSilently() {
        try {
            if (!sessionStorage.getItem('grovia_geo_checked')) {
                sessionStorage.setItem('grovia_geo_checked', '1');
                fetch('/api/location/detect', { credentials: 'same-origin' }).catch(function () {});
            }
        } catch (e) {}
    }

    // 8. Mobile swipe up/down to close story overlay
    function bindStorySwipeClose() {
        var startY = null;
        document.addEventListener('touchstart', function (e) {
            if (e.target && e.target.closest && e.target.closest('#zuck-modal, .story-viewer-modal')) {
                startY = e.touches[0].clientY;
            }
        }, { passive: true });
        document.addEventListener('touchend', function (e) {
            if (startY === null) return;
            var endY = (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0].clientY : startY;
            if (Math.abs(endY - startY) > 75) {
                var closeBtn = document.querySelector('#zuck-modal .close, .story-viewer-modal [data-dismiss]');
                if (closeBtn) closeBtn.click();
            }
            startY = null;
        }, { passive: true });
    }

    // 8b. Emoji & sticker picker reliability inside modals, chat & comments
    function bindEmojiStickerEnhancements() {
        // Keep emoji-menu above FlyonUI modals & prevent tab switches from collapsing dropdown
        document.addEventListener('click', function (ev) {
            var menu = ev.target && ev.target.closest ? ev.target.closest('.emoji-menu') : null;
            if (!menu) return;
            var tabRadio = ev.target.closest('label') && ev.target.closest('label').querySelector('input[type="radio"][name^="emoji-tab-"]');
            if (tabRadio) {
                ev.stopPropagation();
                setTimeout(function () {
                    var root = menu.querySelector('.group\\/emoji');
                    if (!root) return;
                    var checked = root.querySelector('input[name^="emoji-tab-"]:checked');
                    var mode = checked ? checked.value : 'emojis';
                    var panels = root.children;
                    // Toggle panels explicitly as fallback alongside CSS :has()
                    for (var i = 0; i < panels.length; i++) {
                        var p = panels[i];
                        if (p.querySelector('[data-emoji-grid]')) {
                            p.style.display = (mode === 'emojis') ? 'block' : 'none';
                        } else if (p.querySelector('[data-sticker]')) {
                            p.style.display = (mode === 'stickers') ? 'block' : 'none';
                        } else if (p.querySelector('[data-gif-grid]')) {
                            p.style.display = (mode === 'gifs') ? 'block' : 'none';
                        }
                    }
                }, 0);
            }
            // After inserting emoji/sticker into Quill, sync hidden editor immediately
            var pickBtn = ev.target.closest('[data-emoji-value], [data-sticker]');
            if (pickBtn) {
                setTimeout(function () {
                    var form = menu.closest('.x-form');
                    if (!form) return;
                    var qEl = form.querySelector('.js_quill');
                    var q = qEl && window.jQuery && window.jQuery(qEl).data('quill');
                    if (q && q.root) {
                        var hidden = form.querySelector('.js_publisher-hidden-editor');
                        if (hidden) hidden.value = q.root.innerHTML;
                        var ta = form.querySelector('textarea.js_publisher-scraper');
                        if (ta) {
                            ta.value = q.getText();
                            ta.dispatchEvent(new Event('input', { bubbles: true }));
                        }
                    }
                }, 20);
            }
        }, true);
    }

    document.addEventListener('DOMContentLoaded', function () {
        syncStatusBarTheme();
        enforceVideoDataSaver();
        bindHorizontalWheelScroll();
        initPusherRealtime();
        registerServiceWorker();
        syncGeoSilently();
        bindStorySwipeClose();
        bindEmojiStickerEnhancements();
        ensureCarouselsVisible();

        new MutationObserver(syncStatusBarTheme).observe(document.documentElement, {
            attributes: true,
            attributeFilter: ['class', 'data-theme'],
        });
    });

    window.addEventListener('load', ensureCarouselsVisible);
})();
