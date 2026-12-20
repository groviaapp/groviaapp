// Smart Zuck.js stories loader backed by MongoDB /api/stories + per-item seen tracking

(function () {
    'use strict';

    let storiesInstance = null;
    const seenSyncCache = new Set();
    const storyItemsLookup = new Map();
    const storyMetaLookup = new Map();
    const capturedThumbCache = new Map();
    const STHUMB_STORAGE_KEY = 'bg_sthumb_v1';

    try {
        const stored = JSON.parse(localStorage.getItem(STHUMB_STORAGE_KEY) || '{}');
        Object.entries(stored).forEach(([k, v]) => {
            if (typeof v === 'string' && v.startsWith('data:image/')) capturedThumbCache.set(k, v);
        });
    } catch {}

    function persistStoryThumb(videoUrl, dataUrl) {
        if (!videoUrl || !dataUrl || dataUrl.length > 45000) return;
        capturedThumbCache.set(videoUrl, dataUrl);
        try {
            const entries = Array.from(capturedThumbCache.entries()).slice(-16);
            localStorage.setItem(STHUMB_STORAGE_KEY, JSON.stringify(Object.fromEntries(entries)));
        } catch {}
    }

    function getStoriesEl() {
        return document.getElementById('stories');
    }

    function isVideoFileUrl(url) {
        return /\.(mp4|webm|mov|m4v|ogv|3gp)(\?|$)/i.test(String(url || '').trim());
    }

    function captureVideoFrameThumb(videoUrl) {
        if (!videoUrl) return Promise.resolve('');
        if (capturedThumbCache.has(videoUrl)) return Promise.resolve(capturedThumbCache.get(videoUrl));
        const conn = navigator.connection;
        if (conn && (conn.saveData || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g')) {
            return Promise.resolve('');
        }
        return new Promise((resolve) => {
            const vid = document.createElement('video');
            let settled = false;
            const finish = (dataUrl) => {
                if (settled) return;
                settled = true;
                try { vid.pause(); vid.removeAttribute('src'); vid.load(); } catch {}
                if (dataUrl) persistStoryThumb(videoUrl, dataUrl);
                resolve(dataUrl || '');
            };
            const timer = setTimeout(() => finish(''), 4000);
            const extract = () => {
                try {
                    const w = Math.min(480, vid.videoWidth || 360);
                    const h = vid.videoHeight && vid.videoWidth ? Math.round((w * vid.videoHeight) / vid.videoWidth) : 480;
                    const c = document.createElement('canvas');
                    c.width = w;
                    c.height = h;
                    c.getContext('2d').drawImage(vid, 0, 0, w, h);
                    const out = c.toDataURL('image/jpeg', 0.78);
                    clearTimeout(timer);
                    finish(out);
                } catch {
                    clearTimeout(timer);
                    finish('');
                }
            };
            vid.crossOrigin = 'anonymous';
            vid.muted = true;
            vid.playsInline = true;
            vid.preload = 'metadata';
            vid.addEventListener('loadeddata', () => {
                try {
                    if (Number.isFinite(vid.duration) && vid.duration > 0.3) {
                        vid.currentTime = Math.min(0.6, vid.duration * 0.15);
                    } else {
                        extract();
                    }
                } catch { extract(); }
            }, { once: true });
            vid.addEventListener('seeked', extract, { once: true });
            vid.addEventListener('error', () => { clearTimeout(timer); finish(''); }, { once: true });
            vid.src = videoUrl;
        });
    }

    function pauseModalVideos() {
        document.querySelectorAll('#zuck-modal video').forEach((v) => {
            try { v.pause(); } catch {}
        });
    }

    function getCurrentUserId() {
        return document.querySelector('meta[name="current-user-id"]')?.getAttribute('content') || '';
    }

    function closeZuckModalSafe() {
        pauseModalVideos();
        try {
            if (storiesInstance && typeof storiesInstance.internalData?.close === 'function') {
                storiesInstance.internalData.close();
                return;
            }
        } catch {}
        const closeBtn = document.querySelector('#zuck-modal .story-viewer:not(.next):not(.previous) .close, #zuck-modal .close');
        if (closeBtn) {
            closeBtn.click();
            return;
        }
        const modal = document.getElementById('zuck-modal');
        if (modal) {
            modal.classList.remove('animated');
            modal.style.display = 'none';
            document.body.classList.remove('story-open');
        }
    }

    function attachZuckSwipeClose() {
        const modal = document.getElementById('zuck-modal');
        if (!modal || modal.dataset.swipeBound === '1') return;
        modal.dataset.swipeBound = '1';
        let startX = 0;
        let startY = 0;
        let startTime = 0;

        modal.addEventListener('touchstart', (e) => {
            if (!e.touches || e.touches.length !== 1) return;
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            startTime = Date.now();
        }, { passive: true });

        modal.addEventListener('touchend', (e) => {
            if (!e.changedTouches || !e.changedTouches.length) return;
            const dx = e.changedTouches[0].clientX - startX;
            const dy = e.changedTouches[0].clientY - startY;
            const dt = Date.now() - startTime;
            if (dt < 650 && Math.abs(dy) >= 65 && Math.abs(dy) > Math.abs(dx) * 1.35) {
                closeZuckModalSafe();
            }
        }, { passive: true });
    }

    window.__attachZuckSwipeClose = attachZuckSwipeClose;

    function syncOwnerOverlayControls(storyId, idx) {
        const meta = storyMetaLookup.get(String(storyId));
        const rawList = storyItemsLookup.get(String(storyId)) || [];
        const rawItem = rawList[idx];
        const viewerEl = document.querySelector(`#zuck-modal .story-viewer[data-story-id="${storyId}"]`);
        if (!viewerEl) return;

        let bar = viewerEl.querySelector('.js-zuck-owner-bar');
        if (!meta?.isOwn || !rawItem) {
            bar?.remove();
            return;
        }
        if (!bar) {
            bar = document.createElement('div');
            bar.className = 'js-zuck-owner-bar position-absolute bottom-0 start-0 end-0 p-3 d-flex align-items-center justify-content-between gap-2';
            bar.style.zIndex = '100020';
            bar.style.background = 'linear-gradient(0deg, rgba(0,0,0,0.72) 0%, rgba(0,0,0,0) 100%)';
            viewerEl.appendChild(bar);
        }
        const vc = Number(rawItem.viewsCount || rawItem.seenCount || 0);
        bar.innerHTML = `
            <button type="button" class="btn btn-sm btn-light bg-opacity-75 rounded-pill px-3 js-open-story-viewers" data-story-id="${storyId}" data-item-id="${rawItem.id}">
                <i class="bi bi-eye-fill me-1 text-primary"></i><span>${vc} ${vc === 1 ? 'view' : 'views'}</span>
            </button>
            <button type="button" class="btn btn-sm btn-danger rounded-pill px-3 js-delete-story-slide" data-story-id="${storyId}" data-item-id="${rawItem.id}">
                <i class="bi bi-trash me-1"></i>Delete
            </button>
        `;
    }

    function getActiveSlideIndex(storyId) {
        const activeEl = document.querySelector(`#zuck-modal .story-viewer[data-story-id="${storyId}"] .slides .item.active`);
        if (activeEl) {
            const parsed = parseInt(activeEl.getAttribute('data-index') || '', 10);
            if (Number.isFinite(parsed) && parsed >= 0) return parsed;
        }
        const st = storiesInstance?.data?.[storyId];
        return typeof st?.currentItem === 'number' ? st.currentItem : 0;
    }

    function markItemSeenAt(storyId, idx) {
        const rawList = storyItemsLookup.get(String(storyId)) || [];
        const rawItem = rawList[idx];
        const itemId = rawItem?.id;
        if (!storyId || !itemId) return;

        rawItem.seen = true;
        const zItems = storiesInstance?.data?.[storyId]?.items;
        if (Array.isArray(zItems) && zItems[idx]) {
            zItems[idx].seen = true;
        }
        const allSeen = rawList.length > 0 && rawList.every((it) => Boolean(it.seen));
        if (allSeen) {
            if (storiesInstance?.data?.[storyId]) storiesInstance.data[storyId].seen = true;
            const cardEl = getStoriesEl()?.querySelector(`.story[data-id="${storyId}"]`);
            if (cardEl) cardEl.classList.add('seen');
        }

        if (!getCurrentUserId()) return;
        const key = `${storyId}:${itemId}`;
        if (seenSyncCache.has(key)) return;
        seenSyncCache.add(key);

        const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
        fetch(`/api/stories/${encodeURIComponent(storyId)}/items/${encodeURIComponent(itemId)}/seen`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                ...(csrf ? { 'x-csrf-token': csrf } : {}),
            },
            body: JSON.stringify({}),
        }).catch(() => {});
    }

    function mountFrozenVideoSnapshot(previewContainer, videoUrl) {
        if (!previewContainer || !videoUrl || previewContainer.querySelector('video.story-video-snapshot')) return;
        const vid = document.createElement('video');
        vid.className = 'story-video-snapshot';
        vid.muted = true;
        vid.playsInline = true;
        vid.preload = 'metadata';
        vid.disablePictureInPicture = true;
        vid.setAttribute('aria-hidden', 'true');
        vid.addEventListener('play', () => { try { vid.pause(); } catch {} });
        vid.addEventListener('loadeddata', () => { try { vid.pause(); } catch {} }, { once: true });
        vid.src = videoUrl.includes('#') ? videoUrl : `${videoUrl}#t=0.5`;
        previewContainer.innerHTML = '';
        previewContainer.appendChild(vid);
    }

    function decorateVideoStoryThumbnails(storiesEl) {
        if (!storiesEl) return;
        storiesEl.querySelectorAll('.story[data-id]').forEach((card) => {
            const sid = card.getAttribute('data-id');
            const items = storyItemsLookup.get(String(sid)) || [];
            const previewItem = items.find((it) => !it.seen) || items[items.length - 1] || items[0];
            if (!previewItem || previewItem.type !== 'video') return;
            const linkEl = card.querySelector('.item-link') || card;
            if (!linkEl.querySelector('.story-video-badge')) {
                const badge = document.createElement('span');
                badge.className = 'story-video-badge';
                badge.title = 'Video status';
                badge.innerHTML = '<i class="bi bi-play-fill"></i>';
                linkEl.appendChild(badge);
            }
            if (!previewItem.hasImageThumb && previewItem.src) {
                let gotCanvas = false;
                const snapFallback = setTimeout(() => {
                    if (gotCanvas) return;
                    const previewBox = card.querySelector('.item-preview');
                    mountFrozenVideoSnapshot(previewBox, previewItem.src);
                }, 1400);
                captureVideoFrameThumb(previewItem.src).then((dataUrl) => {
                    if (dataUrl) {
                        gotCanvas = true;
                        clearTimeout(snapFallback);
                        const existingSnap = card.querySelector('.item-preview video.story-video-snapshot');
                        if (existingSnap) {
                            const previewBox = card.querySelector('.item-preview');
                            if (previewBox) previewBox.innerHTML = `<img src="${dataUrl}" />`;
                            return;
                        }
                        const img = card.querySelector('.item-preview img') || card.querySelector('img');
                        if (img) img.src = dataUrl;
                        return;
                    }
                    clearTimeout(snapFallback);
                    const previewBox = card.querySelector('.item-preview');
                    mountFrozenVideoSnapshot(previewBox, previewItem.src);
                }).catch(() => {
                    clearTimeout(snapFallback);
                    const previewBox = card.querySelector('.item-preview');
                    mountFrozenVideoSnapshot(previewBox, previewItem.src);
                });
            }
        });
    }

    function buildStories(items) {
        const storiesEl = getStoriesEl();
        if (!storiesEl || typeof Zuck === 'undefined') return;
        const timestamp = () => Math.floor(Date.now() / 1000);
        storyItemsLookup.clear();
        storyMetaLookup.clear();
        const mapped = (items || []).map((s) => {
            const sid = String(s.id);
            const fallbackAvatar = s.photo || '/images/avatar/placeholder.jpg';
            const storyItems = (s.items || []).map((it) => {
                const isVid = (it.type || 'photo') === 'video';
                const rawPreview = it.preview || '';
                const validPreview = rawPreview && !isVideoFileUrl(rawPreview) && (!isVid || rawPreview !== it.src)
                    ? rawPreview
                    : fallbackAvatar;
                const cachedThumb = isVid && it.src ? capturedThumbCache.get(it.src) : '';
                return {
                    id: String(it.id),
                    type: it.type || 'photo',
                    length: it.length || 5,
                    src: it.src,
                    preview: cachedThumb || validPreview,
                    hasImageThumb: Boolean(it.hasImageThumb || cachedThumb || (!isVid && !isVideoFileUrl(validPreview))),
                    link: it.link || '',
                    linkText: it.linkText || '',
                    seen: Boolean(it.seen),
                    seenCount: Number(it.viewsCount || it.seenCount || 0),
                    viewsCount: Number(it.viewsCount || it.seenCount || 0),
                    time: it.time || timestamp(),
                };
            });
            storyItemsLookup.set(sid, storyItems.map((it) => ({ ...it })));
            storyMetaLookup.set(sid, { isOwn: Boolean(s.isOwn), name: s.name || 'User' });
            const unseen = storyItems.some((it) => !it.seen);
            return {
                id: sid,
                photo: fallbackAvatar,
                name: s.name || 'User',
                link: s.link || '#',
                lastUpdated: s.lastUpdated || timestamp(),
                seen: storyItems.length ? !unseen : false,
                items: storyItems,
            };
        });

        storiesEl.innerHTML = '';
        storiesInstance = new Zuck('stories', {
            backNative: false,
            previousTap: true,
            skin: 'snapgram',
            autoFullSize: false,
            avatars: false,
            paginationArrows: true,
            list: false,
            cubeEffect: true,
            localStorage: false,
            stories: mapped,
            callbacks: {
                onOpen(storyId, callback) {
                    const rawList = storyItemsLookup.get(String(storyId)) || [];
                    const firstUnseenIdx = rawList.findIndex((it) => !it.seen);
                    if (storiesInstance?.data?.[storyId]) {
                        storiesInstance.data[storyId].currentItem = firstUnseenIdx >= 0 ? firstUnseenIdx : 0;
                    }
                    callback();
                    attachZuckSwipeClose();
                    const idx = getActiveSlideIndex(storyId);
                    markItemSeenAt(storyId, idx);
                    syncOwnerOverlayControls(storyId, idx);
                },
                onView(storyId) {
                    attachZuckSwipeClose();
                    const idx = getActiveSlideIndex(storyId);
                    markItemSeenAt(storyId, idx);
                    syncOwnerOverlayControls(storyId, idx);
                },
                onNavigateItem(storyId, _nextItemId, callback) {
                    callback();
                    const idx = getActiveSlideIndex(storyId);
                    markItemSeenAt(storyId, idx);
                    syncOwnerOverlayControls(storyId, idx);
                },
                onEnd(storyId, callback) {
                    pauseModalVideos();
                    markItemSeenAt(storyId, getActiveSlideIndex(storyId));
                    callback();
                },
                onClose(storyId, callback) {
                    pauseModalVideos();
                    markItemSeenAt(storyId, getActiveSlideIndex(storyId));
                    callback();
                },
            },
        });
        decorateVideoStoryThumbnails(storiesEl);
    }

    async function loadStories() {
        const storiesEl = getStoriesEl();
        if (!storiesEl || typeof Zuck === 'undefined') return;
        try {
            const res = await fetch('/api/stories');
            const data = await res.json();
            if (data.ok && Array.isArray(data.stories) && data.stories.length > 0) {
                buildStories(data.stories);
                return;
            }
        } catch (err) {
            // Fall through to empty state
        }
        buildStories([]);
    }

    window.reloadSocialStories = loadStories;
    window.mountSocialStories = loadStories;

    window.openSocialStory = function openSocialStory(storyId, fallbackUrl) {
        const storiesEl = getStoriesEl();
        if (storyId && storiesEl) {
            const trigger = storiesEl.querySelector(`.story[data-id="${storyId}"] .item-link`)
                || storiesEl.querySelector(`.story[data-id="${storyId}"] > a`);
            if (trigger) {
                trigger.click();
                return true;
            }
        }
        if (fallbackUrl) {
            window.location.href = fallbackUrl;
        }
        return false;
    };

    if (!window.__babagangZuckClickBound) {
        window.__babagangZuckClickBound = true;
        document.addEventListener('click', (e) => {
            const btn = e.target.closest('.js-play-story');
            if (!btn) return;
            const storyId = btn.dataset.storyId;
            const fallback = btn.dataset.fallbackUrl || btn.getAttribute('href');
            const storiesEl = getStoriesEl();
            if (storyId && storiesEl && storiesEl.querySelector(`.story[data-id="${storyId}"]`)) {
                e.preventDefault();
                window.openSocialStory(storyId, fallback);
            }
        });
    }

    loadStories();
})();
