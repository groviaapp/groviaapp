(function () {
  'use strict';

  let csrfToken = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
  const currentUserId = document.querySelector('meta[name="current-user-id"]')?.getAttribute('content') || '';

  function getBrowserTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    } catch {
      return '';
    }
  }

  function formatLocalShortDate(dateValue) {
    if (!dateValue) return 'Just now';
    const tz = window.__VIEWER_TIMEZONE__ || getBrowserTimeZone();
    try {
      return new Date(dateValue).toLocaleDateString([], tz ? { timeZone: tz } : undefined);
    } catch {
      return new Date(dateValue).toLocaleDateString();
    }
  }

  function formatLocalShortTime(dateValue) {
    if (!dateValue) return '';
    const tz = window.__VIEWER_TIMEZONE__ || getBrowserTimeZone();
    try {
      return new Date(dateValue).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        ...(tz ? { timeZone: tz } : {}),
      });
    } catch {
      return new Date(dateValue).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
  }

  function syncBrowserTimeZoneCookie() {
    const tz = getBrowserTimeZone();
    if (!tz) return '';
    const cookieHit = document.cookie.match(/(?:^|;\s*)social_tz=([^;]+)/);
    const cookieTz = cookieHit ? decodeURIComponent(cookieHit[1]) : '';
    if (cookieTz !== tz || window.__VIEWER_TIMEZONE__ !== tz) {
      document.cookie = `social_tz=${encodeURIComponent(tz)};path=/;max-age=${90 * 24 * 60 * 60};SameSite=Lax`;
      window.__VIEWER_TIMEZONE__ = tz;
      apiFetch('/api/preferences/timezone', {
        method: 'POST',
        body: JSON.stringify({ timeZone: tz }),
      }).catch(() => {});
    }
    return tz;
  }

  const softPageCache = new Map();
  const SOFT_CACHE_PREFIX = `bg_pjax_v1:${currentUserId || 'guest'}:${window.__VIEWER_LANG__ || 'en'}:`;

  function clearPrefetchCache() {
    softPageCache.clear();
    try {
      const toRemove = [];
      for (let i = 0; i < sessionStorage.length; i += 1) {
        const k = sessionStorage.key(i);
        if (k && k.startsWith('bg_pjax_v1:')) toRemove.push(k);
      }
      toRemove.forEach((k) => sessionStorage.removeItem(k));
    } catch { }
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_PREFETCH' });
      }
    } catch { }
  }

  async function apiFetch(url, options = {}) {
    const headers = new Headers(options.headers || {});
    if (csrfToken && !headers.has('x-csrf-token')) {
      headers.set('x-csrf-token', csrfToken);
    }
    if (options.body && !(options.body instanceof FormData) && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    if (!headers.has('Accept')) headers.set('Accept', 'application/json');

    const res = await fetch(url, { ...options, headers });
    const data = await res.json().catch(() => ({ ok: false, error: 'Invalid server response' }));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    const method = String(options.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      clearPrefetchCache();
    }
    return data;
  }

  function showToast(message, variant = 'primary') {
    let container = document.getElementById('appGlobalToastContainer');
    if (!container) {
      container = document.createElement('div');
      container.id = 'appGlobalToastContainer';
      container.className = 'toast-container position-fixed top-0 end-0 p-3';
      container.style.zIndex = '1090';
      document.body.appendChild(container);
    }
    const toastEl = document.createElement('div');
    toastEl.className = `toast align-items-center text-bg-${variant} border-0 show`;
    toastEl.setAttribute('role', 'alert');
    toastEl.innerHTML = `<div class="d-flex"><div class="toast-body">${escapeHtml(message)}</div><button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button></div>`;
    container.appendChild(toastEl);
    setTimeout(() => toastEl.remove(), 4000);
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function verifiedTickHtml(user) {
    return (user && (user.isVerifiedBadge || user.isVerified || user.planTier === 'pro'))
      ? '<i class="bi bi-patch-check-fill text-success small ms-1 flex-shrink-0"></i>'
      : '';
  }

  function renderCommentHtml(c, postId, postOwnerId = '') {
    const author = c.authorId || {};
    const cname = [author.firstName, author.lastName].filter(Boolean).join(' ') || 'Member';
    const cTick = verifiedTickHtml(author);
    const authorIdStr = String(author._id || author || '');
    const isMine = currentUserId && authorIdStr === String(currentUserId);
    let resolvedOwnerId = postOwnerId;
    if (!resolvedOwnerId) {
      const cardEl = document.querySelector(`.js-post-card[data-post-id="${postId}"]`);
      resolvedOwnerId = cardEl?.dataset?.postOwnerId || '';
    }
    const isCreatorReplyEligible = Boolean(currentUserId && resolvedOwnerId && String(resolvedOwnerId) === String(currentUserId) && authorIdStr && !isMine);
    const privItem = isCreatorReplyEligible
      ? `<li class="nav-item"><a class="nav-link text-primary js-comment-private-reply" href="#!" data-comment-id="${escapeHtml(c._id)}" data-post-id="${escapeHtml(postId)}" data-recipient-id="${escapeHtml(authorIdStr)}" data-recipient-name="${escapeHtml(cname)}"><i class="bi bi-envelope pe-1"></i>Message privately</a></li>`
      : '';
    const delItem = isMine
      ? `<li class="nav-item"><a class="nav-link text-danger js-comment-delete" href="#!" data-comment-id="${escapeHtml(c._id)}">Delete</a></li>`
      : '';
    const cContentHtml = (c._translation && c._translation.isTranslated)
      ? `<p class="small mb-0 js-trans-body" data-translated="${escapeHtml(c._translation.displayText)}" data-original="${escapeHtml(c._translation.originalText)}" data-state="translated">${escapeHtml(c._translation.displayText)}</p><small class="text-secondary opacity-75 d-block fst-italic" style="font-size:0.72rem;"><i class="bi bi-translate me-1"></i>${escapeHtml(c._translation.label)} · <a href="#" class="text-secondary text-decoration-underline js-toggle-trans">${escapeHtml(window.__I18N__?.seeOriginal || 'See original')}</a></small>`
      : `<p class="small mb-0">${escapeHtml(c.content)}</p>`;
    const repliesHtml = Array.isArray(c.replies) && c.replies.length
      ? `<ul class="comment-item-nested list-unstyled">${c.replies.map((r) => {
        const ra = r.authorId || {};
        const rname = [ra.firstName, ra.lastName].filter(Boolean).join(' ') || 'Member';
        const rTick = verifiedTickHtml(ra);
        const rContentHtml = (r._translation && r._translation.isTranslated)
          ? `<p class="small mb-0 js-trans-body" data-translated="${escapeHtml(r._translation.displayText)}" data-original="${escapeHtml(r._translation.originalText)}" data-state="translated">${escapeHtml(r._translation.displayText)}</p><small class="text-secondary opacity-75 d-block fst-italic" style="font-size:0.72rem;"><i class="bi bi-translate me-1"></i>${escapeHtml(r._translation.label)} · <a href="#" class="text-secondary text-decoration-underline js-toggle-trans">${escapeHtml(window.__I18N__?.seeOriginal || 'See original')}</a></small>`
          : `<p class="small mb-0">${escapeHtml(r.content)}</p>`;
        return `<li class="comment-item" data-comment-id="${escapeHtml(r._id)}"><div class="d-flex"><div class="avatar avatar-xs"><a href="/u/${escapeHtml(ra.username || 'member')}"><img alt="" class="avatar-img rounded-circle" src="${escapeHtml(ra.avatarUrl || '/images/avatar/06.jpg')}"/></a></div><div class="ms-2"><div class="bg-light p-3 rounded"><div class="d-flex justify-content-between"><h6 class="mb-1"><a href="/u/${escapeHtml(ra.username || 'member')}">${escapeHtml(rname)}${rTick}</a></h6><small class="ms-2">Just now</small></div>${rContentHtml}</div></div></div></li>`;
      }).join('')}</ul>`
      : '';
    return `<li class="comment-item" data-comment-id="${escapeHtml(c._id)}"><div class="d-flex position-relative"><div class="avatar avatar-xs"><a href="/u/${escapeHtml(author.username || 'member')}"><img alt="" class="avatar-img rounded-circle" src="${escapeHtml(author.avatarUrl || '/images/avatar/05.jpg')}"/></a></div><div class="ms-2 flex-grow-1"><div class="bg-light rounded-start-top-0 p-3 rounded"><div class="d-flex justify-content-between"><h6 class="mb-1"><a href="/u/${escapeHtml(author.username || 'member')}">${escapeHtml(cname)}${cTick}</a></h6><small class="ms-2">${c.createdAt ? formatLocalShortDate(c.createdAt) : 'Just now'}</small></div>${cContentHtml}</div><ul class="nav nav-divider py-2 small"><li class="nav-item"><a class="nav-link js-comment-react ${c.viewerLiked ? 'active' : ''}" href="#!" data-comment-id="${escapeHtml(c._id)}">Like (<span class="js-c-likes">${c.likesCount || 0}</span>)</a></li><li class="nav-item"><a class="nav-link js-comment-reply-toggle" href="#!" data-comment-id="${escapeHtml(c._id)}" data-post-id="${escapeHtml(postId)}">Reply</a></li>${privItem}${delItem}</ul></div></div>${repliesHtml}</li>`;
  }

  async function computeSha256(file) {
    if (!window.crypto || !window.crypto.subtle) return '';
    try {
      const buf = await file.arrayBuffer();
      const hash = await crypto.subtle.digest('SHA-256', buf);
      return Array.from(new Uint8Array(hash)).map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return '';
    }
  }

  function generateVideoPosterFile(videoFile) {
    return new Promise((resolve) => {
      if (!videoFile || !String(videoFile.type || '').startsWith('video/')) {
        return resolve({ posterFile: null, durationSec: 0 });
      }
      const video = document.createElement('video');
      const objUrl = URL.createObjectURL(videoFile);
      let settled = false;
      const done = (posterFile, durationSec) => {
        if (settled) return;
        settled = true;
        try { video.pause(); video.removeAttribute('src'); video.load(); } catch { }
        try { URL.revokeObjectURL(objUrl); } catch { }
        resolve({ posterFile: posterFile || null, durationSec: durationSec || 0 });
      };
      const captureFrame = () => {
        try {
          if (!video.videoWidth || !video.videoHeight) return false;
          const w = Math.min(720, video.videoWidth || 640);
          const h = Math.round((w * video.videoHeight) / video.videoWidth);
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          canvas.getContext('2d').drawImage(video, 0, 0, w, h);
          canvas.toBlob((blob) => {
            if (!blob) return done(null, Math.round(video.duration || 0));
            const base = (videoFile.name || 'video').replace(/\.[^.]+$/, '');
            const thumbFile = new File([blob], `${base}-poster.jpg`, { type: 'image/jpeg' });
            done(thumbFile, Math.round(video.duration || 0));
          }, 'image/jpeg', 0.82);
          return true;
        } catch {
          return false;
        }
      };
      const timer = setTimeout(() => {
        if (!captureFrame()) done(null, Number.isFinite(video.duration) ? Math.round(video.duration) : 0);
      }, 5500);
      video.muted = true;
      video.playsInline = true;
      video.preload = 'auto';
      let fallbackTimer = null;
      video.onloadeddata = () => {
        const dur = Number.isFinite(video.duration) ? Math.round(video.duration) : 0;
        const seekTo = dur > 0.6 ? Math.min(0.6, dur * 0.15) : 0.05;
        fallbackTimer = setTimeout(() => {
          clearTimeout(timer);
          if (!captureFrame()) done(null, dur);
        }, 1600);
        try { video.currentTime = seekTo; } catch {
          clearTimeout(fallbackTimer);
          clearTimeout(timer);
          if (!captureFrame()) done(null, dur);
        }
      };
      video.onseeked = () => {
        clearTimeout(fallbackTimer);
        clearTimeout(timer);
        if (!captureFrame()) done(null, Math.round(video.duration || 0));
      };
      video.onerror = () => {
        clearTimeout(fallbackTimer);
        clearTimeout(timer);
        done(null, 0);
      };
      video.src = objUrl;
    });
  }

  function compressImageBeforeUpload(file, purpose = 'post') {
    const mime = String(file?.type || '');
    if (!mime.startsWith('image/') || mime === 'image/gif' || mime === 'image/svg+xml' || (file.size && file.size < 90 * 1024)) {
      return Promise.resolve(file);
    }
    const maxDim = ['avatar', 'group', 'page'].includes(purpose) ? 512 : 1280;
    const quality = ['avatar', 'group', 'page', 'chat'].includes(purpose) ? 0.78 : 0.8;
    return new Promise((resolve) => {
      const img = new Image();
      const objUrl = URL.createObjectURL(file);
      const cleanup = () => { try { URL.revokeObjectURL(objUrl); } catch { } };
      img.onload = () => {
        try {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (!w || !h) { cleanup(); return resolve(file); }
          if (w > maxDim || h > maxDim) {
            if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
            else { w = Math.round((w * maxDim) / h); h = maxDim; }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          canvas.getContext('2d').drawImage(img, 0, 0, w, h);
          const outMime = mime === 'image/png' ? 'image/webp' : 'image/jpeg';
          canvas.toBlob((blob) => {
            cleanup();
            if (!blob || blob.size >= file.size) return resolve(file);
            const ext = outMime === 'image/webp' ? '.webp' : '.jpg';
            const base = (file.name || 'image').replace(/\.[^.]+$/, '');
            resolve(new File([blob], `${base}${ext}`, { type: outMime }));
          }, outMime, quality);
        } catch {
          cleanup();
          resolve(file);
        }
      };
      img.onerror = () => { cleanup(); resolve(file); };
      img.src = objUrl;
    });
  }

  async function uploadFileToR2(rawFile, purpose = 'post', opts = {}) {
    const file = await compressImageBeforeUpload(rawFile, purpose);
    let generatedThumbUrl = '';
    let durationSec = 0;
    if (!opts.skipThumb && String(file?.type || '').startsWith('video/')) {
      try {
        const extracted = await generateVideoPosterFile(file);
        durationSec = extracted.durationSec || 0;
        if (extracted.posterFile) {
          const thumbUp = await uploadFileToR2(extracted.posterFile, purpose === 'story' ? 'story' : 'post', { skipThumb: true });
          generatedThumbUrl = thumbUp.url || '';
        }
      } catch { }
    }

    const sha256 = await computeSha256(file);
    const intent = await apiFetch('/api/media/presign', {
      method: 'POST',
      body: JSON.stringify({
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        sha256,
        purpose,
      }),
    });

    if (intent.deduplicated) {
      return {
        assetId: intent.assetId,
        url: intent.publicUrl,
        thumbUrl: generatedThumbUrl || intent.thumbUrl || intent.publicUrl,
        mimeType: file.type,
        durationSec,
      };
    }

    if (intent.uploadUrl) {
      const putRes = await fetch(intent.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': file.type || 'application/octet-stream' },
        body: file,
      });
      if (!putRes.ok) throw new Error('Media upload failed.');
      const confirmed = await apiFetch('/api/media/confirm', {
        method: 'POST',
        body: JSON.stringify({ assetId: intent.assetId, thumbUrl: generatedThumbUrl || undefined }),
      });
      return {
        assetId: intent.assetId,
        url: confirmed.asset.publicUrl,
        thumbUrl: generatedThumbUrl || confirmed.asset.variants?.thumbUrl || confirmed.asset.publicUrl,
        mimeType: confirmed.asset.mimeType,
        durationSec,
      };
    }

    // Fallback direct upload when R2 credentials are not set in .env
    const fd = new FormData();
    fd.append('file', file);
    fd.append('purpose', purpose);
    const up = await apiFetch('/api/media/upload', { method: 'POST', body: fd });
    return {
      assetId: up.assetId,
      url: up.url,
      thumbUrl: generatedThumbUrl || up.thumbUrl || up.url,
      mimeType: up.mimeType,
      durationSec,
    };
  }

  // Wire existing Dropzone instances to Cloudflare R2
  function wireDropzones() {
    document.querySelectorAll('.js-r2-dropzone').forEach((dzEl) => {
      dzEl._uploadedMedia = [];
      const purpose = dzEl.dataset.purpose || 'post';
      const dz = dzEl.dropzone;
      if (dz) {
        dz.options.autoProcessQueue = false;
        dz.on('addedfile', async (file) => {
          try {
            if (dzEl.id === 'storyDropzoneBox' && typeof window.__onStoryLocalPreview === 'function') {
              window.__onStoryLocalPreview(file, 'uploading');
            }
            const uploaded = await uploadFileToR2(file, purpose);
            dzEl._uploadedMedia.push(uploaded);
            file.previewElement?.classList.add('dz-success');
            if (dzEl.id === 'storyDropzoneBox' && typeof window.__onStoryLocalPreview === 'function') {
              window.__onStoryLocalPreview(file, 'ready', uploaded);
            }
            showToast('Media uploaded to storage.', 'success');
          } catch (err) {
            file.previewElement?.classList.add('dz-error');
            if (dzEl.id === 'storyDropzoneBox' && typeof window.__onStoryLocalPreview === 'function') {
              window.__onStoryLocalPreview(file, 'error');
            }
            showToast(err.message, 'danger');
          }
        });
      }
    });
  }

  // Auto-generate posters for existing feed/video elements and suggested video story cards lacking a poster
  function hydrateMissingVideoPosters(root = document) {
    const VTHUMB_KEY = 'bg_vthumb_v1';
    let thumbStore = {};
    try { thumbStore = JSON.parse(localStorage.getItem(VTHUMB_KEY) || '{}') || {}; } catch { thumbStore = {}; }
    const saveThumb = (url, dataUrl) => {
      if (!url || !dataUrl || dataUrl.length > 45000) return;
      thumbStore[url] = dataUrl;
      try {
        const keys = Object.keys(thumbStore);
        if (keys.length > 16) keys.slice(0, keys.length - 16).forEach((k) => { delete thumbStore[k]; });
        localStorage.setItem(VTHUMB_KEY, JSON.stringify(thumbStore));
      } catch { }
    };
    const conn = navigator.connection;
    const isLowData = Boolean(conn && (conn.saveData || /2g|3g/.test(conn.effectiveType || '')));

    const extractRemoteFrame = (srcUrl, onReady) => {
      if (thumbStore[srcUrl]) { onReady(thumbStore[srcUrl]); return; }
      if (isLowData) return;
      try {
        const probe = document.createElement('video');
        probe.crossOrigin = 'anonymous';
        probe.muted = true;
        probe.playsInline = true;
        probe.preload = 'metadata';
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          try {
            if (!probe.videoWidth || !probe.videoHeight) return;
            const w = Math.min(480, probe.videoWidth);
            const h = Math.round((w * probe.videoHeight) / probe.videoWidth);
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            canvas.getContext('2d').drawImage(probe, 0, 0, w, h);
            const dataUrl = canvas.toDataURL('image/jpeg', 0.74);
            if (dataUrl && dataUrl.length > 64) {
              saveThumb(srcUrl, dataUrl);
              onReady(dataUrl);
            }
          } catch { }
          try { probe.pause(); probe.removeAttribute('src'); probe.load(); } catch { }
        };
        probe.onloadeddata = () => {
          try { probe.currentTime = Math.min(0.4, (probe.duration || 1) * 0.15); } catch { finish(); }
        };
        probe.onseeked = finish;
        probe.src = srcUrl;
      } catch { }
    };

    root.querySelectorAll('video.player-html, video.js-auto-poster').forEach((vid) => {
      if (vid.getAttribute('poster') || vid.dataset.posterAttempted === '1') return;
      vid.dataset.posterAttempted = '1';
      const srcEl = vid.querySelector('source');
      const srcUrl = (vid.currentSrc || srcEl?.getAttribute('src') || vid.getAttribute('src') || '').split('#')[0];
      if (!srcUrl) return;
      extractRemoteFrame(srcUrl, (dataUrl) => {
        vid.setAttribute('poster', dataUrl);
        const plyrWrap = vid.closest('.plyr');
        const posterEl = plyrWrap?.querySelector('.plyr__poster');
        if (posterEl) posterEl.style.backgroundImage = `url("${dataUrl}")`;
      });
    });

    root.querySelectorAll('[data-video-thumb-src]').forEach((card) => {
      if (card.dataset.thumbAttempted === '1') return;
      card.dataset.thumbAttempted = '1';
      const vUrl = card.getAttribute('data-video-thumb-src') || '';
      if (!vUrl) return;
      const mountSuggestedVideoSnap = () => {
        if (card.querySelector('video.story-video-snapshot')) return;
        const vid = document.createElement('video');
        vid.className = 'story-video-snapshot position-absolute top-0 start-0 w-100 h-100';
        vid.style.zIndex = '0';
        vid.muted = true;
        vid.playsInline = true;
        vid.preload = 'metadata';
        vid.disablePictureInPicture = true;
        vid.setAttribute('aria-hidden', 'true');
        vid.addEventListener('play', () => { try { vid.pause(); } catch { } });
        vid.addEventListener('loadeddata', () => { try { vid.pause(); } catch { } }, { once: true });
        vid.src = vUrl.includes('#') ? vUrl : `${vUrl}#t=0.5`;
        card.prepend(vid);
        const overlay = card.querySelector('.card-img-overlay');
        if (overlay) overlay.style.zIndex = '2';
      };
      let gotCanvas = false;
      extractRemoteFrame(vUrl, (dataUrl) => {
        gotCanvas = true;
        card.style.backgroundImage = `url("${dataUrl}")`;
      });
      setTimeout(() => {
        if (!gotCanvas) mountSuggestedVideoSnap();
      }, 1500);
    });
  }

  // Global Search Typeahead
  const searchInput = document.getElementById('globalSearchInput');
  const searchDropdown = document.getElementById('globalSearchDropdown');
  if (searchInput && searchDropdown) {
    let searchTimer = null;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      const q = searchInput.value.trim();
      if (q.length < 2) {
        searchDropdown.style.display = 'none';
        return;
      }
      searchTimer = setTimeout(async () => {
        try {
          const data = await apiFetch(`/api/search?q=${encodeURIComponent(q)}&limit=4`);
          const r = data.results || {};
          const items = [];
          (r.users || []).forEach((u) => items.push(`<a class="dropdown-item d-flex align-items-center gap-2 py-2" href="/u/${u.username}"><img src="${u.avatarUrl || '/images/avatar/07.jpg'}" class="avatar-img rounded-circle" style="width:28px;height:28px;object-fit:cover;"><span>${escapeHtml(u.firstName)} ${escapeHtml(u.lastName)} <small class="text-secondary">@${escapeHtml(u.username)}</small></span></a>`));
          (r.groups || []).forEach((g) => items.push(`<a class="dropdown-item py-2" href="/groups/${g.slug}"><i class="bi bi-people me-2"></i>${escapeHtml(g.name)}</a>`));
          (r.events || []).forEach((ev) => items.push(`<a class="dropdown-item py-2" href="/events/${ev._id}"><i class="bi bi-calendar-event me-2"></i>${escapeHtml(ev.title)}</a>`));
          (r.posts || []).forEach((p) => items.push(`<a class="dropdown-item py-2 text-truncate" href="/posts/${p._id}"><i class="bi bi-file-text me-2"></i>${escapeHtml((p.content || p.title || '').slice(0, 50))}</a>`));

          searchDropdown.innerHTML = items.length
            ? items.join('') + `<div class="dropdown-divider"></div><a class="dropdown-item text-center text-primary small" href="/search?q=${encodeURIComponent(q)}">See all results</a>`
            : `<div class="p-2 small text-secondary text-center">No matches for "${escapeHtml(q)}"</div>`;
          searchDropdown.style.display = 'block';
        } catch {
          searchDropdown.style.display = 'none';
        }
      }, 250);
    });
    document.addEventListener('click', (ev) => {
      if (!searchInput.contains(ev.target) && !searchDropdown.contains(ev.target)) {
        searchDropdown.style.display = 'none';
      }
    });
  }

  // Delegated UI Event Handlers
  document.addEventListener('click', async (e) => {
    // Poll / Feeling / Location / Question drawers inside #modalCreateFeed
    const openFeelingDrawer = (modal) => {
      modal?.querySelector('.js-feeling-drawer')?.classList.remove('d-none');
      modal?.querySelector('.js-feeling-input')?.focus();
    };
    const openLocationDrawer = (modal) => {
      modal?.querySelector('.js-location-drawer')?.classList.remove('d-none');
      modal?.querySelector('.js-location-drawer .js-geo-address-input')?.focus();
    };
    const setQuestionMode = (modal, enable) => {
      if (!modal) return;
      const typeInput = modal.querySelector('.js-composer-post-type');
      const pillsWrap = modal.querySelector('.js-composer-meta-pills');
      const qPill = modal.querySelector('.js-pill-question');
      const ta = modal.querySelector('textarea[name="content"]');
      if (typeInput) typeInput.value = enable ? 'question' : 'text';
      if (qPill) qPill.classList.toggle('d-none', !enable);
      if (pillsWrap) pillsWrap.classList.toggle('d-none', !enable);
      if (ta) {
        ta.placeholder = enable ? 'Ask the community a question...' : 'Share your thoughts...';
        if (enable) ta.focus();
      }
    };

    const pollToggle = e.target.closest('.js-toggle-poll-fields');
    if (pollToggle) {
      e.preventDefault();
      pollToggle.closest('.modal-body')?.querySelector('.js-poll-fields')?.classList.toggle('d-none');
      return;
    }
    if (e.target.closest('.js-close-poll-drawer')) {
      e.target.closest('.js-poll-fields')?.classList.add('d-none');
      return;
    }
    const feelToggle = e.target.closest('.js-toggle-feeling-drawer');
    if (feelToggle) {
      e.preventDefault();
      feelToggle.closest('.modal-body')?.querySelector('.js-feeling-drawer')?.classList.toggle('d-none');
      return;
    }
    if (e.target.closest('.js-close-feeling-drawer')) {
      e.target.closest('.js-feeling-drawer')?.classList.add('d-none');
      return;
    }
    const pickFeel = e.target.closest('.js-pick-feeling');
    if (pickFeel) {
      const drawer = pickFeel.closest('.js-feeling-drawer');
      const inp = drawer?.querySelector('.js-feeling-input');
      if (inp) inp.value = pickFeel.dataset.feeling || '';
      return;
    }
    const locToggle = e.target.closest('.js-toggle-location-drawer');
    if (locToggle) {
      e.preventDefault();
      const drawer = locToggle.closest('.modal-body')?.querySelector('.js-location-drawer');
      if (drawer) {
        drawer.classList.toggle('d-none');
        if (!drawer.classList.contains('d-none')) drawer.querySelector('.js-geo-address-input')?.focus();
      }
      return;
    }
    if (e.target.closest('.js-close-location-drawer')) {
      e.target.closest('.js-location-drawer')?.classList.add('d-none');
      return;
    }
    const qToggle = e.target.closest('.js-toggle-question-mode');
    if (qToggle) {
      e.preventDefault();
      const modal = document.getElementById('modalCreateFeed');
      const curType = modal?.querySelector('.js-composer-post-type')?.value;
      setQuestionMode(modal, curType !== 'question');
      return;
    }
    if (e.target.closest('.js-clear-question')) {
      e.preventDefault();
      setQuestionMode(document.getElementById('modalCreateFeed'), false);
      return;
    }

    if (e.target.closest('.js-open-feeling-modal')) {
      setTimeout(() => openFeelingDrawer(document.getElementById('modalCreateFeed')), 200);
    }

    const openPoll = e.target.closest('.js-open-poll-modal');
    if (openPoll) {
      setTimeout(() => {
        const modal = document.getElementById('modalCreateFeed');
        setQuestionMode(modal, false);
        modal?.querySelector('.js-poll-fields')?.classList.remove('d-none');
        modal?.querySelector('input[name="pollQuestion"]')?.focus();
      }, 200);
    }

    const openQuestion = e.target.closest('.js-open-question-modal');
    if (openQuestion) {
      setTimeout(() => setQuestionMode(document.getElementById('modalCreateFeed'), true), 200);
    }

    const liveBtn = e.target.closest('.js-live-video-btn');
    if (liveBtn) {
      e.preventDefault();
      bootstrap.Modal.getInstance(document.getElementById('modalCreateFeed'))?.hide();
      const vidModal = document.getElementById('feedActionVideo');
      if (vidModal) new bootstrap.Modal(vidModal).show();
      return;
    }

    const trayToggle = e.target.closest('.js-react-tray-toggle');
    if (trayToggle) {
      e.preventDefault();
      const tray = trayToggle.closest('.js-react-wrapper')?.querySelector('.js-react-tray');
      document.querySelectorAll('.js-react-tray').forEach((t) => { if (t !== tray) t.classList.add('d-none'); });
      tray?.classList.toggle('d-none');
      return;
    }
    if (!e.target.closest('.js-react-wrapper')) {
      document.querySelectorAll('.js-react-tray').forEach((t) => t.classList.add('d-none'));
    }

    // Toggle comments on feed cards (hidden on feed until user taps Comments; loads only a small preview)
    const toggleCommentsBtn = e.target.closest('.js-toggle-comments');
    if (toggleCommentsBtn) {
      e.preventDefault();
      const postId = toggleCommentsBtn.dataset.postId;
      const card = toggleCommentsBtn.closest('.js-post-card');
      const section = card?.querySelector('.js-comments-section');
      if (!section) return;
      const willOpen = section.classList.contains('d-none');
      section.classList.toggle('d-none', !willOpen);
      toggleCommentsBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      toggleCommentsBtn.classList.toggle('active', willOpen);

      if (willOpen && section.dataset.loaded !== '1') {
        const list = section.querySelector('.js-comment-list');
        const summaryEl = section.querySelector('.js-comments-preview-summary');
        if (list) list.innerHTML = '<li class="small text-secondary py-2">Loading comments...</li>';
        try {
          const data = await apiFetch(`/api/posts/${postId}/comments?limit=2`);
          section.dataset.loaded = '1';
          if (list) {
            list.innerHTML = '';
            const items = data.comments || [];
            if (!items.length) {
              list.innerHTML = '<li class="small text-secondary py-1 js-no-comments">No comments yet.</li>';
            } else {
              items.forEach((c) => list.insertAdjacentHTML('beforeend', renderCommentHtml(c, postId)));
            }
            if (summaryEl) {
              const total = data.totalTopLevel || items.length;
              if (data.hasMore && total > items.length) {
                summaryEl.textContent = `Showing ${items.length} of ${total} comments`;
              } else {
                summaryEl.textContent = '';
              }
            }
          }
        } catch (err) {
          if (list) list.innerHTML = `<li class="small text-danger py-1">${escapeHtml(err.message)}</li>`;
        }
      }
      if (willOpen) {
        section.querySelector('textarea[name="content"]')?.focus();
      }
      return;
    }

    // Load more comments on full Post Details page
    const loadMoreCommentsBtn = e.target.closest('.js-load-more-comments');
    if (loadMoreCommentsBtn) {
      e.preventDefault();
      const postId = loadMoreCommentsBtn.dataset.postId;
      const offset = Number(loadMoreCommentsBtn.dataset.offset || 0);
      loadMoreCommentsBtn.disabled = true;
      try {
        const data = await apiFetch(`/api/posts/${postId}/comments?all=1&limit=50&offset=${offset}`);
        const list = loadMoreCommentsBtn.closest('.js-comments-section')?.querySelector('.js-comment-list');
        const items = data.comments || [];
        if (list && items.length) {
          items.forEach((c) => list.insertAdjacentHTML('beforeend', renderCommentHtml(c, postId)));
        }
        if (data.hasMore) {
          loadMoreCommentsBtn.dataset.offset = String(offset + items.length);
          loadMoreCommentsBtn.disabled = false;
        } else {
          loadMoreCommentsBtn.remove();
        }
      } catch (err) {
        loadMoreCommentsBtn.disabled = false;
        showToast(err.message, 'danger');
      }
      return;
    }

    // Post Reaction (Optimistic + multi-reaction support)
    const reactBtn = e.target.closest('.js-post-react');
    if (reactBtn) {
      e.preventDefault();
      const postId = reactBtn.dataset.postId;
      const pickedType = reactBtn.dataset.type || 'like';
      const wrapper = reactBtn.closest('.js-react-wrapper') || reactBtn.parentElement;
      const mainBtn = wrapper?.querySelector('.nav-link.js-post-react') || reactBtn;
      const countEl = mainBtn.querySelector('.js-like-count');
      const labelEl = mainBtn.querySelector('.js-like-label');
      const iconEl = mainBtn.querySelector('.js-react-icon');
      const tray = wrapper?.querySelector('.js-react-tray');
      if (tray) tray.classList.add('d-none');

      const labelMap = { like: 'Liked', love: 'Love', haha: 'Haha', wow: 'Wow', sad: 'Sad' };
      const iconMap = {
        like: 'bi-hand-thumbs-up-fill',
        love: 'bi-heart-fill text-danger',
        haha: 'bi-emoji-laughing-fill text-warning',
        wow: 'bi-emoji-surprise-fill text-info',
        sad: 'bi-emoji-frown-fill text-secondary',
      };
      const prevActive = mainBtn.classList.contains('active');
      const prevType = mainBtn.dataset.type || 'like';
      const prevCount = parseInt(countEl?.textContent || '0', 10);

      try {
        const res = await apiFetch(`/api/posts/${postId}/react`, {
          method: 'POST',
          body: JSON.stringify({ type: pickedType }),
        });
        const activeType = res.activeReaction;
        if (countEl) countEl.textContent = String(res.likesCount ?? 0);
        mainBtn.classList.toggle('active', Boolean(activeType));
        mainBtn.dataset.type = activeType || 'like';
        if (labelEl) labelEl.textContent = activeType ? (labelMap[activeType] || 'Liked') : 'Like';
        if (iconEl) iconEl.className = `bi ${activeType ? (iconMap[activeType] || 'bi-hand-thumbs-up-fill') : 'bi-hand-thumbs-up-fill'} pe-1 js-react-icon`;
      } catch (err) {
        mainBtn.classList.toggle('active', prevActive);
        mainBtn.dataset.type = prevType;
        if (countEl) countEl.textContent = String(prevCount);
        showToast(err.message, 'danger');
      }
      return;
    }

    // Save / Bookmark Post (syncs both Save post & Bookmark controls across DOM)
    const saveBtn = e.target.closest('.js-post-save');
    if (saveBtn) {
      e.preventDefault();
      if (!currentUserId) {
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      const postId = saveBtn.dataset.postId;
      try {
        const res = await apiFetch(`/api/posts/${postId}/save`, { method: 'POST' });
        const saved = Boolean(res.saved);
        document.querySelectorAll(`.js-post-save[data-post-id="${postId}"]`).forEach((el) => {
          if (el.classList.contains('js-settings-remove-saved')) {
            if (!saved) {
              el.closest('li[data-saved-post-id]')?.remove();
              const cnt = document.getElementById('savedPostsCount');
              if (cnt) cnt.textContent = String(Math.max(0, parseInt(cnt.textContent || '1', 10) - 1));
            }
            return;
          }
          if (el.dataset.saveMode === 'bookmark') {
            el.innerHTML = `<i class="bi ${saved ? 'bi-bookmark-check-fill text-primary' : 'bi-bookmark-check'} fa-fw pe-2"></i>${saved ? 'Bookmarked' : 'Bookmark'}`;
          } else {
            el.innerHTML = `<i class="bi ${saved ? 'bi-bookmark-fill text-primary' : 'bi-bookmark'} fa-fw pe-2"></i>${saved ? 'Unsave post' : 'Save post'}`;
          }
        });
        showToast(saved ? 'Post saved & bookmarked.' : 'Removed from saved posts.', 'success');
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Hide Post (expected flow: replace with inline Undo banner & persist HiddenPost)
    const hideBtn = e.target.closest('.js-post-hide');
    if (hideBtn) {
      e.preventDefault();
      if (!currentUserId) {
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      const postId = hideBtn.dataset.postId;
      const card = hideBtn.closest('.js-post-card');
      try {
        await apiFetch(`/api/posts/${postId}/hide`, { method: 'POST' });
        if (card && card.parentElement) {
          window.__hiddenPostCards = window.__hiddenPostCards || new Map();
          window.__hiddenPostCards.set(postId, card);
          const undoCard = document.createElement('div');
          undoCard.className = 'card card-body js-hidden-post-placeholder';
          undoCard.dataset.postId = postId;
          undoCard.innerHTML = `
            <div class="d-flex align-items-center justify-content-between gap-2 flex-wrap">
              <div class="d-flex align-items-center gap-2">
                <i class="bi bi-x-circle text-secondary fs-5"></i>
                <div>
                  <div class="small fw-semibold">Post hidden</div>
                  <div class="smaller text-secondary">You won't see this post in your feed anymore.</div>
                </div>
              </div>
              <div class="d-flex align-items-center gap-2">
                <button type="button" class="btn btn-xs btn-primary-soft js-post-unhide" data-post-id="${escapeHtml(postId)}">Undo</button>
                <button type="button" class="btn btn-xs btn-light js-dismiss-hidden-notice" aria-label="Dismiss">&times;</button>
              </div>
            </div>`;
          card.replaceWith(undoCard);
        }
        showToast('Post hidden from your feed.', 'info');
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    const dismissNoticeBtn = e.target.closest('.js-dismiss-hidden-notice');
    if (dismissNoticeBtn) {
      e.preventDefault();
      dismissNoticeBtn.closest('.js-hidden-post-placeholder')?.remove();
      return;
    }

    // Unhide Post (from inline Undo or Settings modal)
    const unhideBtn = e.target.closest('.js-post-unhide');
    if (unhideBtn) {
      e.preventDefault();
      const postId = unhideBtn.dataset.postId;
      try {
        await apiFetch(`/api/posts/${postId}/unhide`, { method: 'POST' });
        const ph = unhideBtn.closest('.js-hidden-post-placeholder');
        const cachedCard = window.__hiddenPostCards?.get(postId);
        if (ph && cachedCard) {
          ph.replaceWith(cachedCard);
          window.__hiddenPostCards.delete(postId);
        } else {
          unhideBtn.closest('li[data-hidden-post-id]')?.remove();
          const cnt = document.getElementById('hiddenPostsCount');
          if (cnt) cnt.textContent = String(Math.max(0, parseInt(cnt.textContent || '1', 10) - 1));
        }
        showToast('Post restored to your feed.', 'success');
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Delete Post
    const delPostBtn = e.target.closest('.js-post-delete');
    if (delPostBtn) {
      e.preventDefault();
      if (!confirm('Delete this post permanently?')) return;
      try {
        await apiFetch(`/api/posts/${delPostBtn.dataset.postId}`, { method: 'DELETE' });
        delPostBtn.closest('.js-post-card')?.remove();
        showToast('Post deleted.', 'success');
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Open Edit Post Modal
    const editOpenBtn = e.target.closest('.js-post-edit-open');
    if (editOpenBtn) {
      e.preventDefault();
      document.getElementById('editPostId').value = editOpenBtn.dataset.postId;
      document.getElementById('editPostContent').value = decodeURIComponent(editOpenBtn.dataset.content || '');
      new bootstrap.Modal(document.getElementById('modalEditPost')).show();
      return;
    }

    // Open Share to News Feed Modal (supports Posts and Events with optional custom caption)
    const repostBtn = e.target.closest('.js-repost-feed, .js-event-share-feed');
    if (repostBtn) {
      e.preventDefault();
      if (!currentUserId) {
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      const isEvent = repostBtn.classList.contains('js-event-share-feed');
      const modalEl = document.getElementById('modalShareToFeed');
      if (modalEl) {
        document.getElementById('shareFeedRepostId').value = isEvent ? '' : (repostBtn.dataset.postId || '');
        document.getElementById('shareFeedEventId').value = isEvent ? (repostBtn.dataset.eventId || '') : '';
        const capEl = document.getElementById('shareFeedCaption');
        if (capEl) capEl.value = '';
        const titleEl = document.getElementById('shareFeedModalTitle');
        if (titleEl) titleEl.textContent = isEvent ? 'Share Event to News Feed' : 'Share Post to News Feed';
        const authEl = document.getElementById('shareFeedPreviewAuthor');
        const snipEl = document.getElementById('shareFeedPreviewSnippet');
        const thumbEl = document.getElementById('shareFeedPreviewThumb');
        if (authEl) authEl.textContent = isEvent ? (repostBtn.dataset.title || 'Event') : (repostBtn.dataset.shareAuthor || 'Shared Post');
        if (snipEl) snipEl.textContent = repostBtn.dataset.shareSnippet || '';
        const thumbUrl = repostBtn.dataset.shareThumb || '';
        if (thumbEl) {
          if (thumbUrl) {
            thumbEl.src = thumbUrl;
            thumbEl.classList.remove('d-none');
          } else {
            thumbEl.classList.add('d-none');
          }
        }
        new bootstrap.Modal(modalEl).show();
        setTimeout(() => capEl?.focus(), 200);
      }
      return;
    }

    // Open Send via Direct Message Modal (Posts & Events)
    const dmShareBtn = e.target.closest('.js-share-dm');
    if (dmShareBtn) {
      e.preventDefault();
      if (!currentUserId) {
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      const modalEl = document.getElementById('modalSendViaDM');
      if (modalEl) {
        document.getElementById('dmSharePostId').value = dmShareBtn.dataset.postId || '';
        document.getElementById('dmShareEventId').value = dmShareBtn.dataset.eventId || '';
        document.getElementById('dmShareUrl').value = dmShareBtn.dataset.shareUrl || (dmShareBtn.dataset.eventId ? `/events/${dmShareBtn.dataset.eventId}` : `/posts/${dmShareBtn.dataset.postId}`);
        document.getElementById('dmSharePreviewAuthor').textContent = dmShareBtn.dataset.shareAuthor || 'Share';
        document.getElementById('dmSharePreviewSnippet').textContent = dmShareBtn.dataset.shareSnippet || '';
        const thumbEl = document.getElementById('dmSharePreviewThumb');
        const tUrl = dmShareBtn.dataset.shareThumb || '';
        if (thumbEl) {
          if (tUrl) {
            thumbEl.src = tUrl;
            thumbEl.classList.remove('d-none');
          } else {
            thumbEl.classList.add('d-none');
          }
        }
        const noteEl = document.getElementById('dmShareNoteInput');
        if (noteEl) noteEl.value = '';
        const listEl = document.getElementById('dmShareContactsList');
        if (listEl) listEl.innerHTML = '<p class="small text-secondary mb-0 text-center py-2">Loading contacts...</p>';
        new bootstrap.Modal(modalEl).show();
        try {
          const data = await apiFetch('/api/messaging/contacts');
          const users = data.users || [];
          if (!users.length) {
            listEl.innerHTML = '<p class="small text-secondary mb-0 text-center py-2">No active contacts available.</p>';
          } else {
            listEl.innerHTML = users
              .map(
                (u) => `
                  <label class="d-flex align-items-center gap-2 py-2 border-bottom js-dm-contact-row" data-name="${escapeHtml((u.fullName + ' ' + u.username).toLowerCase())}" style="cursor:pointer;">
                    <input type="checkbox" class="form-check-input mt-0" name="dmRecipientIds" value="${escapeHtml(u._id)}"/>
                    <img src="${escapeHtml(u.avatarUrl || '/images/avatar/01.jpg')}" alt="" class="avatar-img rounded-circle" style="width:32px;height:32px;object-fit:cover;"/>
                    <div class="overflow-hidden">
                      <div class="fw-semibold fs-6 text-truncate">${escapeHtml(u.fullName)}</div>
                      <div class="small text-secondary text-truncate">@${escapeHtml(u.username)}</div>
                    </div>
                  </label>`
              )
              .join('');
          }
        } catch (err) {
          if (listEl) listEl.innerHTML = `<p class="small text-danger mb-0">${escapeHtml(err.message)}</p>`;
        }
      }
      return;
    }

    // Copy Link (Clipboard API + fallback for non-HTTPS origins)
    const copyBtn = e.target.closest('.js-copy-link');
    if (copyBtn) {
      e.preventDefault();
      const fullUrl = new URL(copyBtn.dataset.url || location.pathname, location.origin).href;
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(fullUrl).then(
          () => showToast('Link copied to clipboard.', 'success'),
          () => {
            const ta = Object.assign(document.createElement('textarea'), { value: fullUrl });
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
            showToast('Link copied to clipboard.', 'success');
          }
        );
      } else {
        const ta = Object.assign(document.createElement('textarea'), { value: fullUrl });
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        showToast('Link copied to clipboard.', 'success');
      }
      return;
    }

    // Open Report Modal
    const reportBtn = e.target.closest('.js-open-report');
    if (reportBtn) {
      e.preventDefault();
      if (!currentUserId) {
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      document.getElementById('reportTargetType').value = reportBtn.dataset.targetType || 'post';
      document.getElementById('reportTargetId').value = reportBtn.dataset.targetId || '';
      document.getElementById('reportTargetOwnerId').value = reportBtn.dataset.ownerId || '';
      const detailsEl = document.querySelector('#modalReportContent textarea[name="details"]');
      if (detailsEl) detailsEl.value = '';
      new bootstrap.Modal(document.getElementById('modalReportContent')).show();
      return;
    }

    // Follow / Unfollow User (synced across feed menus, Who to follow, Followers, and profile headers)
    const followBtn = e.target.closest('.js-follow-btn');
    if (followBtn) {
      e.preventDefault();
      if (!currentUserId) {
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      const targetId = followBtn.dataset.userId;
      if (!targetId) return;
      try {
        const res = await apiFetch(`/api/users/${targetId}/follow`, { method: 'POST' });
        const isNowFollowing = Boolean(res.following);
        const canUnfollow = res.canUnfollow !== false;
        document.querySelectorAll(`.js-follow-btn[data-user-id="${targetId}"]`).forEach((btn) => {
          const icon = btn.querySelector('i');
          if (btn.classList.contains('rounded-circle')) {
            btn.classList.toggle('btn-primary', isNowFollowing);
            btn.classList.toggle('btn-primary-soft', !isNowFollowing);
            if (icon) icon.className = isNowFollowing ? 'bi bi-person-check-fill' : 'fa-solid fa-plus';
            btn.title = isNowFollowing ? (canUnfollow ? 'Unfollow' : 'Following') : 'Follow';
          } else if (btn.classList.contains('dropdown-item')) {
            const uname = btn.dataset.userName || '';
            const iconCls = isNowFollowing ? 'bi bi-person-dash fa-fw pe-2' : 'bi bi-person-plus fa-fw pe-2';
            const verb = isNowFollowing ? 'Unfollow' : 'Follow';
            btn.innerHTML = `<i class="${iconCls}"></i>${verb}${uname ? ' ' + escapeHtml(uname) : ''}`;
          } else {
            const inactiveVerb = btn.dataset.followBack === '1' ? 'Follow back' : 'Follow';
            if (isNowFollowing && !canUnfollow) {
              btn.classList.remove('btn-primary-soft', 'btn-danger-soft');
              btn.classList.add('btn-primary');
              btn.disabled = true;
              btn.title = 'Protected admin account';
              btn.innerHTML = '<i class="bi bi-person-check-fill pe-1"></i> Following';
            } else {
              btn.classList.toggle('btn-danger-soft', isNowFollowing);
              btn.classList.toggle('btn-primary-soft', !isNowFollowing);
              btn.classList.remove('btn-primary');
              btn.innerHTML = isNowFollowing
                ? '<i class="bi bi-person-dash pe-1"></i> Unfollow'
                : `<i class="bi bi-person-plus pe-1"></i> ${inactiveVerb}`;
            }
          }
        });
        if (typeof res.followersCount === 'number') {
          document.querySelectorAll(`.js-followers-count[data-user-id="${targetId}"]`).forEach((el) => {
            el.textContent = String(res.followersCount);
          });
        }
        showToast(isNowFollowing ? 'Following user.' : 'Unfollowed user.', 'success');
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Block / Unblock User
    const blockBtn = e.target.closest('.js-user-block');
    if (blockBtn) {
      e.preventDefault();
      if (!currentUserId) {
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      const uid = blockBtn.dataset.userId;
      const uname = blockBtn.dataset.userName || 'this user';
      try {
        await apiFetch(`/api/users/${uid}/block`, { method: 'POST' });
        showToast(`Blocked ${uname}. Manage blocked users in Settings.`, 'warning');
        if (blockBtn.closest('.js-post-card')) {
          blockBtn.closest('.js-post-card')?.remove();
        } else {
          setTimeout(() => location.reload(), 350);
        }
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    const unblockBtn = e.target.closest('.js-user-unblock');
    if (unblockBtn) {
      e.preventDefault();
      const uid = unblockBtn.dataset.userId;
      const uname = unblockBtn.dataset.userName || 'user';
      try {
        await apiFetch(`/api/users/${uid}/unblock`, { method: 'POST' });
        const row = unblockBtn.closest('li[data-blocked-user-id]');
        if (row) {
          row.remove();
          const cnt = document.getElementById('blockedUsersCount');
          if (cnt) cnt.textContent = String(Math.max(0, parseInt(cnt.textContent || '1', 10) - 1));
          const list = document.getElementById('blockedUsersModalList');
          if (list && !list.querySelector('li[data-blocked-user-id]')) {
            list.innerHTML = '<li class="list-group-item px-0 text-secondary small">You have not blocked any accounts.</li>';
          }
          showToast(`Unblocked ${uname}.`, 'success');
        } else {
          showToast(`Unblocked ${uname}.`, 'success');
          setTimeout(() => location.reload(), 350);
        }
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Send Connection Request (supports recipient email verification policy)
    const connReqBtn = e.target.closest('.js-conn-request');
    if (connReqBtn) {
      e.preventDefault();
      try {
        await apiFetch('/api/connections/request', {
          method: 'POST',
          body: JSON.stringify({ recipientId: connReqBtn.dataset.userId }),
        });
        connReqBtn.textContent = 'Requested';
        connReqBtn.disabled = true;
        showToast('Connection request sent.', 'success');
      } catch (err) {
        if (err.message && err.message.toLowerCase().includes('verify their email')) {
          const emailGuess = window.prompt('This member requires their email address to connect. Enter their email:');
          if (emailGuess) {
            try {
              await apiFetch('/api/connections/request', {
                method: 'POST',
                body: JSON.stringify({ recipientId: connReqBtn.dataset.userId, knownEmail: emailGuess.trim() }),
              });
              connReqBtn.textContent = 'Requested';
              connReqBtn.disabled = true;
              showToast('Connection request sent.', 'success');
              return;
            } catch (e2) {
              showToast(e2.message, 'danger');
              return;
            }
          }
        }
        showToast(err.message, 'danger');
      }
      return;
    }

    // Respond Connection Request
    const connRespBtn = e.target.closest('.js-conn-respond');
    if (connRespBtn) {
      e.preventDefault();
      try {
        await apiFetch(`/api/connections/${connRespBtn.dataset.id}/respond`, {
          method: 'POST',
          body: JSON.stringify({ action: connRespBtn.dataset.action }),
        });
        connRespBtn.closest('.d-flex')?.replaceWith(Object.assign(document.createElement('span'), {
          className: 'badge bg-success bg-opacity-10 text-success',
          textContent: connRespBtn.dataset.action === 'accept' ? 'Accepted' : 'Declined',
        }));
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Comment React / Delete
    const cReact = e.target.closest('.js-comment-react');
    if (cReact) {
      e.preventDefault();
      try {
        const res = await apiFetch(`/api/comments/${cReact.dataset.commentId}/react`, { method: 'POST' });
        cReact.classList.toggle('active', res.liked);
        const cnt = cReact.querySelector('.js-c-likes');
        if (cnt) cnt.textContent = String(res.likesCount);
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    const cDel = e.target.closest('.js-comment-delete');
    if (cDel) {
      e.preventDefault();
      try {
        await apiFetch(`/api/comments/${cDel.dataset.commentId}`, { method: 'DELETE' });
        const card = cDel.closest('.js-post-card');
        cDel.closest('.comment-item')?.remove();
        const cntEl = card?.querySelector('.js-comment-count');
        if (cntEl) cntEl.textContent = String(Math.max(0, parseInt(cntEl.textContent || '0', 10) - 1));
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Language switcher & translation original/translated text toggle
    const setLangLink = e.target.closest('.js-set-lang');
    if (setLangLink) {
      e.preventDefault();
      const lang = setLangLink.dataset.lang || 'en';
      try {
        await apiFetch('/api/preferences/language', {
          method: 'POST',
          body: JSON.stringify({ language: lang }),
        });
      } catch { /* fallback redirect */ }
      location.reload();
      return;
    }

    const transToggle = e.target.closest('.js-toggle-trans');
    if (transToggle) {
      e.preventDefault();
      const container = transToggle.closest('div, li, .card-body');
      const bodyEl = container?.querySelector('.js-trans-body') || transToggle.closest('small')?.previousElementSibling;
      if (bodyEl && bodyEl.dataset) {
        const showOrig = bodyEl.dataset.state !== 'original';
        bodyEl.textContent = showOrig ? (bodyEl.dataset.original || '') : (bodyEl.dataset.translated || '');
        bodyEl.dataset.state = showOrig ? 'original' : 'translated';
        transToggle.textContent = showOrig
          ? (window.__I18N__?.seeTranslation || 'See translation')
          : (window.__I18N__?.seeOriginal || 'See original');
      }
      return;
    }

    const cReplyToggle = e.target.closest('.js-comment-reply-toggle');
    if (cReplyToggle) {
      e.preventDefault();
      if (!currentUserId) {
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      const item = cReplyToggle.closest('.comment-item');
      if (!item) return;
      let existingForm = item.querySelector('.js-comment-reply-form');
      if (existingForm) {
        existingForm.remove();
        return;
      }
      const postId = cReplyToggle.dataset.postId;
      const parentId = cReplyToggle.dataset.commentId;
      const formWrap = document.createElement('form');
      formWrap.className = 'w-100 position-relative mt-1 mb-2 ps-4 js-comment-reply-form';
      formWrap.dataset.postId = postId;
      formWrap.dataset.parentId = parentId;
      formWrap.innerHTML = '<textarea class="form-control form-control-sm pe-5 bg-light" name="content" placeholder="Write a reply..." rows="1" style="resize: none;"></textarea><button class="nav-link bg-transparent px-3 position-absolute top-50 end-0 translate-middle-y border-0 text-primary" type="submit" aria-label="Reply"><i class="bi bi-send-fill"></i></button>';
      item.appendChild(formWrap);
      formWrap.querySelector('textarea')?.focus();
      return;
    }

    const cPrivateBtn = e.target.closest('.js-comment-private-reply');
    if (cPrivateBtn) {
      e.preventDefault();
      if (!currentUserId) {
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      const item = cPrivateBtn.closest('.comment-item');
      if (!item) return;
      let existingPriv = item.querySelector('.js-comment-private-form');
      if (existingPriv) {
        existingPriv.remove();
        return;
      }
      const recipientName = cPrivateBtn.dataset.recipientName || 'commenter';
      const privForm = document.createElement('form');
      privForm.className = 'w-100 position-relative mt-1 mb-2 ps-4 js-comment-private-form';
      privForm.dataset.postId = cPrivateBtn.dataset.postId || '';
      privForm.dataset.commentId = cPrivateBtn.dataset.commentId || '';
      privForm.dataset.recipientId = cPrivateBtn.dataset.recipientId || '';
      privForm.dataset.recipientName = recipientName;
      privForm.innerHTML = `<div class="smaller text-primary mb-1"><i class="bi bi-lock-fill me-1"></i>Private DM to ${escapeHtml(recipientName)}</div><div class="position-relative"><textarea class="form-control form-control-sm pe-5 bg-light" name="message" placeholder="Send private message to ${escapeHtml(recipientName)}..." rows="1" style="resize: none;"></textarea><button class="nav-link bg-transparent px-3 position-absolute top-50 end-0 translate-middle-y border-0 text-primary" type="submit" aria-label="Send private DM"><i class="bi bi-send-fill"></i></button></div>`;
      item.appendChild(privForm);
      privForm.querySelector('textarea')?.focus();
      return;
    }

    // Mark All Notifications Read
    const markAllBtn = e.target.closest('.js-mark-all-read');
    if (markAllBtn) {
      e.preventDefault();
      try {
        await apiFetch('/api/notifications/mark-all-read', { method: 'POST' });
        document.getElementById('navNotifBlink')?.classList.add('d-none');
        const badge = document.getElementById('navNotifCountBadge');
        if (badge) badge.textContent = '0 new';
        document.querySelectorAll('.badge-unread').forEach((el) => el.classList.remove('badge-unread'));
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Floating Chat Toast Opener
    const chatOpener = e.target.closest('.js-open-chat-toast');
    if (chatOpener) {
      e.preventDefault();
      const convId = chatOpener.dataset.conversationId;
      const toastEl = document.getElementById('chatToast');
      if (toastEl && convId) {
        document.getElementById('chatToastConvId').value = convId;
        const peerInput = document.getElementById('chatToastPeerId');
        if (peerInput) peerInput.value = chatOpener.dataset.peerId || '';
        document.getElementById('chatToastTitle').textContent = chatOpener.dataset.title || 'Chat';
        document.getElementById('chatToastAvatar').src = chatOpener.dataset.avatar || '/images/avatar/01.jpg';
        new bootstrap.Toast(toastEl).show();
        loadChatToastMessages(convId);
      }
      return;
    }

    // Open New Message Compose Toast ("New message" / "Create group chat")
    const composeOpener = e.target.closest('.js-open-new-chat-compose, .js-open-group-compose');
    if (composeOpener) {
      e.preventDefault();
      const isGroup = composeOpener.classList.contains('js-open-group-compose');
      openNewChatCompose(isGroup);
      return;
    }

    // Pick member chip in New Message Compose Toast
    const pickMemberBtn = e.target.closest('.js-pick-chat-member');
    if (pickMemberBtn) {
      e.preventDefault();
      addComposeRecipient({
        _id: pickMemberBtn.dataset.userId,
        fullName: pickMemberBtn.dataset.name,
        avatarUrl: pickMemberBtn.dataset.avatar,
      });
      return;
    }

    // Remove member chip in New Message Compose Toast
    const rmChipBtn = e.target.closest('.js-remove-chat-chip');
    if (rmChipBtn) {
      e.preventDefault();
      removeComposeRecipient(rmChipBtn.dataset.userId);
      return;
    }

    // Insert emoji into message textarea
    const emojiBtn = e.target.closest('.js-insert-emoji');
    if (emojiBtn) {
      e.preventDefault();
      const target = document.querySelector(emojiBtn.dataset.target);
      if (target) {
        target.value += emojiBtn.dataset.emoji;
        target.focus();
      }
      return;
    }

    // Floating Chat Toast actions (mute/archive/delete/mark_unread/call/report)
    const toastAct = e.target.closest('.js-toast-conv-action');
    if (toastAct) {
      e.preventDefault();
      const convId = document.getElementById('chatToastConvId')?.value;
      if (!convId) return;
      try {
        await apiFetch(`/api/conversations/${convId}/action`, {
          method: 'POST',
          body: JSON.stringify({ action: toastAct.dataset.action }),
        });
        showToast('Conversation updated.', 'success');
        if (['delete', 'archive'].includes(toastAct.dataset.action)) {
          bootstrap.Toast.getInstance(document.getElementById('chatToast'))?.hide();
          document.querySelector(`#drawerChatList li[data-conversation-id="${convId}"]`)?.remove();
        }
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    const toastCall = e.target.closest('.js-toast-call');
    if (toastCall) {
      e.preventDefault();
      const convId = document.getElementById('chatToastConvId')?.value;
      const peerId = document.getElementById('chatToastPeerId')?.value;
      const title = document.getElementById('chatToastTitle')?.textContent || 'Chat';
      const avatar = document.getElementById('chatToastAvatar')?.src || '/images/avatar/placeholder.jpg';
      if (convId && Array.isArray(window.__lastToastParticipants) && window.__lastToastParticipants.length) {
        startConversationCall({
          conversationId: convId,
          conversationTitle: title,
          conversationAvatar: avatar,
          participants: window.__lastToastParticipants,
          kind: toastCall.dataset.kind || 'audio',
        });
        return;
      }
      if (convId) {
        apiFetch(`/api/conversations/${convId}/messages?markRead=0`).then((d) => {
          startConversationCall({
            conversationId: convId,
            conversationTitle: title,
            conversationAvatar: avatar,
            participants: d.participants || (peerId ? [{ _id: peerId, fullName: title, avatarUrl: avatar }] : []),
            kind: toastCall.dataset.kind || 'audio',
          });
        }).catch(() => showToast('Could not start call.', 'danger'));
        return;
      }
      if (!peerId) {
        showToast('Open a conversation to start a call.', 'warning');
        return;
      }
      startWebRtcCall({
        targetUserId: peerId,
        targetName: title,
        targetAvatar: avatar,
        kind: toastCall.dataset.kind || 'audio',
      });
      return;
    }

    if (e.target.closest('.js-webrtc-accept')) {
      e.preventDefault();
      acceptIncomingCall();
      return;
    }
    if (e.target.closest('.js-webrtc-decline')) {
      e.preventDefault();
      declineIncomingCall();
      return;
    }
    if (e.target.closest('.js-webrtc-end')) {
      e.preventDefault();
      endActiveCall(true);
      return;
    }
    if (e.target.closest('.js-webrtc-toggle-mic')) {
      e.preventDefault();
      toggleWebRtcMic(e.target.closest('.js-webrtc-toggle-mic'));
      return;
    }
    if (e.target.closest('.js-webrtc-toggle-cam')) {
      e.preventDefault();
      toggleWebRtcCam(e.target.closest('.js-webrtc-toggle-cam'));
      return;
    }
    if (e.target.closest('.js-webrtc-toggle-expand')) {
      e.preventDefault();
      toggleCallExpand();
      return;
    }
    if (e.target.closest('.js-webrtc-toggle-roster')) {
      e.preventDefault();
      toggleCallRoster();
      return;
    }
    if (e.target.closest('.js-webrtc-toggle-monitor')) {
      e.preventDefault();
      toggleWebRtcMonitor(e.target.closest('.js-webrtc-toggle-monitor'));
      return;
    }
    if (e.target.closest('.js-webrtc-ring-all')) {
      e.preventDefault();
      ringCallParticipants(null);
      return;
    }
    const ringOneBtn = e.target.closest('.js-webrtc-ring-member');
    if (ringOneBtn) {
      e.preventDefault();
      ringCallParticipants(ringOneBtn.dataset.userId);
      return;
    }

    const toastReport = e.target.closest('.js-toast-report');
    if (toastReport) {
      e.preventDefault();
      const convId = document.getElementById('chatToastConvId')?.value;
      const peerId = document.getElementById('chatToastPeerId')?.value;
      const rt = document.getElementById('reportTargetType');
      const ri = document.getElementById('reportTargetId');
      const ro = document.getElementById('reportTargetOwnerId');
      if (rt && ri) {
        rt.value = 'message';
        ri.value = convId || '';
        if (ro) ro.value = peerId || '';
        new bootstrap.Modal(document.getElementById('modalReportContent'))?.show();
      }
      return;
    }

    // Event RSVP (buttons & dropdown items)
    const rsvpBtn = e.target.closest('.js-event-rsvp');
    if (rsvpBtn) {
      e.preventDefault();
      if (!currentUserId) {
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      try {
        const targetStatus = rsvpBtn.dataset.status || 'going';
        const res = await apiFetch(`/api/events/${rsvpBtn.dataset.eventId}/rsvp`, {
          method: 'POST',
          body: JSON.stringify({ status: targetStatus, toggle: rsvpBtn.dataset.toggle === 'true' }),
        });
        document.querySelectorAll('.js-event-going-count').forEach((el) => { el.textContent = String(res.goingCount ?? 0); });
        document.querySelectorAll('.js-event-interested-count').forEach((el) => { el.textContent = String(res.interestedCount ?? 0); });
        document.querySelectorAll('.js-event-total-responded').forEach((el) => {
          el.textContent = String((res.goingCount || 0) + (res.interestedCount || 0));
        });
        const card = rsvpBtn.closest('[data-event-card]');
        const attLbl = card?.querySelector('.js-event-attending-label');
        if (attLbl) attLbl.textContent = `${(res.goingCount || 0) + (res.interestedCount || 0)} attending`;

        // Update RSVP toggle button states
        document.querySelectorAll(`.js-event-rsvp[data-event-id="${rsvpBtn.dataset.eventId}"]`).forEach((btn) => {
          if (btn.classList.contains('dropdown-item')) {
            if (btn.dataset.status === 'going') {
              btn.innerHTML = `<i class="bi bi-check2-circle fa-fw pe-1"></i> ${res.status === 'going' ? 'Cancel Going RSVP' : 'Mark as Going'}`;
            }
            return;
          }
          const active = res.status === btn.dataset.status;
          const activeText = btn.dataset.labelActive || (btn.dataset.status === 'going' ? 'Going ✓' : 'Interested ✓');
          const defaultText = btn.dataset.labelDefault || btn.textContent;
          btn.textContent = active ? activeText : defaultText;
          if (btn.dataset.status === 'going') {
            btn.classList.toggle('btn-success', active);
            btn.classList.toggle('btn-primary', !active);
          } else {
            btn.classList.toggle('btn-success', active);
            btn.classList.toggle('btn-success-soft', !active);
          }
        });
        showToast(res.status === 'not_going' ? 'RSVP cleared.' : `RSVP updated: ${res.status}`, 'success');
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Event Share & Copy Link
    const copyEvtBtn = e.target.closest('.js-event-copy-link');
    if (copyEvtBtn) {
      e.preventDefault();
      const fullUrl = new URL(copyEvtBtn.dataset.url || location.href, location.origin).href;
      navigator.clipboard?.writeText(fullUrl).then(
        () => showToast('Event link copied!', 'success'),
        () => showToast(fullUrl, 'info')
      );
      return;
    }

    const shareEvtFeedBtn = e.target.closest('.js-event-share-feed');
    if (shareEvtFeedBtn) {
      return; // handled by unified Share to Feed modal above
    }

    // Group Join / Leave
    const joinGroupBtn = e.target.closest('.js-group-join');
    if (joinGroupBtn) {
      e.preventDefault();
      try {
        const res = await apiFetch(`/api/groups/${joinGroupBtn.dataset.groupId}/join`, { method: 'POST' });
        joinGroupBtn.textContent = res.status === 'pending' ? 'Requested' : 'Joined';
        showToast(res.status === 'pending' ? 'Join request sent.' : 'Joined group!', 'success');
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }
  });

  // Event Interested Checkbox & Poll Option Voting
  document.addEventListener('change', async (e) => {
    const evtCheck = e.target.closest('.js-event-check');
    if (evtCheck) {
      if (!currentUserId) {
        evtCheck.checked = !evtCheck.checked;
        window.location.href = `/sign-in?next=${encodeURIComponent(location.pathname + location.search)}`;
        return;
      }
      try {
        const res = await apiFetch(`/api/events/${evtCheck.dataset.eventId}/rsvp`, {
          method: 'POST',
          body: JSON.stringify({ status: 'interested', toggle: true }),
        });
        evtCheck.checked = res.status === 'interested';
        const card = evtCheck.closest('[data-event-card]');
        const attLbl = card?.querySelector('.js-event-attending-label');
        if (attLbl) attLbl.textContent = `${(res.goingCount || 0) + (res.interestedCount || 0)} attending`;
        document.querySelectorAll('.js-event-interested-count').forEach((el) => { el.textContent = String(res.interestedCount ?? 0); });
        showToast(evtCheck.checked ? 'Marked as Interested!' : 'Removed Interested status.', 'success');
      } catch (err) {
        evtCheck.checked = !evtCheck.checked;
        showToast(err.message, 'danger');
      }
      return;
    }

    const optInput = e.target.closest('.js-poll-option');
    if (!optInput) return;
    const pollBox = optInput.closest('.js-poll-box');
    const postId = pollBox?.dataset.postId;
    if (!postId) return;
    try {
      const res = await apiFetch(`/api/posts/${postId}/poll-vote`, {
        method: 'POST',
        body: JSON.stringify({ optionId: optInput.dataset.optionId }),
      });
      const opts = res.poll?.options || [];
      const total = opts.reduce((s, o) => s + (o.votesCount || 0), 0);
      pollBox.querySelectorAll('.js-poll-option').forEach((inp, idx) => {
        const pct = total > 0 && opts[idx] ? Math.round((opts[idx].votesCount / total) * 100) : 0;
        const label = inp.nextElementSibling;
        const pctSpan = label?.querySelector('.js-poll-pct');
        const fillBar = label?.querySelector('.js-poll-fill');
        if (pctSpan) pctSpan.textContent = `${pct}%`;
        if (fillBar) fillBar.style.width = `${pct}%`;
      });
      const totalEl = pollBox.querySelector('.js-poll-total');
      if (totalEl) totalEl.textContent = `${total} votes`;
    } catch (err) {
      showToast(err.message, 'danger');
    }
  });

  // Form Submissions
  document.addEventListener('submit', async (e) => {
    // Create Post (Inline / Modal / Photo / Video / Poll / Question)
    const postForm = e.target.closest('.js-post-create-form');
    if (postForm) {
      e.preventDefault();
      const fd = new FormData(postForm);
      const dz = postForm.querySelector('.js-r2-dropzone');
      const media = dz?._uploadedMedia || [];
      const pollQuestion = String(fd.get('pollQuestion') || '').trim();
      const pollOptions = [
        fd.get('pollOption1'),
        fd.get('pollOption2'),
        fd.get('pollOption3'),
        fd.get('pollOption4'),
      ].filter(Boolean);
      const externalVideoUrl = String(fd.get('externalVideoUrl') || '').trim();
      const content = String(fd.get('content') || '').trim();

      if (!content && !media.length && !pollQuestion && !externalVideoUrl) {
        showToast('Write something or attach media to post.', 'warning');
        postForm.querySelector('textarea[name="content"]')?.focus();
        return;
      }

      const gLat = Number(fd.get('geoLat'));
      const gLng = Number(fd.get('geoLng'));
      const geo = (Number.isFinite(gLat) && Number.isFinite(gLng) && (Math.abs(gLat) > 0.001 || Math.abs(gLng) > 0.001))
        ? {
            lat: gLat,
            lng: gLng,
            label: String(fd.get('locationCheckIn') || ''),
            city: String(fd.get('geoCity') || ''),
            state: String(fd.get('geoState') || ''),
            country: String(fd.get('geoCountry') || ''),
            source: 'manual',
          }
        : null;
      const submitBtn = postForm.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      try {
          const explicitPostType = String(fd.get('postType') || '').trim();
          const postType = postForm.dataset.formKind === 'photo'
            ? 'photo'
            : postForm.dataset.formKind === 'video'
              ? 'video'
              : (explicitPostType === 'question' ? 'question' : 'text');
          const res = await apiFetch('/api/posts', {
            method: 'POST',
            body: JSON.stringify({
              type: postType,
              content,
              feelingActivity: fd.get('feelingActivity') || '',
              locationCheckIn: fd.get('locationCheckIn') || '',
              ...(geo ? { geo } : {}),
              audience: fd.get('audience') || 'public',
              groupId: fd.get('groupId') || null,
              pollQuestion,
              pollOptions,
              externalVideoUrl,
              media,
            }),
          });

          postForm.reset();
          postForm.querySelectorAll('textarea').forEach((ta) => { ta.style.height = ''; });
          if (dz) {
            dz._uploadedMedia = [];
            try { dz.dropzone?.removeAllFiles(true); } catch { }
          }
          const modalEl = postForm.closest('.modal');
          if (modalEl && typeof bootstrap !== 'undefined') {
            try { bootstrap.Modal.getInstance(modalEl)?.hide(); } catch { }
          }

          const feedContainer = document.querySelector('#feedPostsContainer, #classicFeedList, #profileFeedContainer, #groupFeedContainer');
          if (feedContainer && res.cardHtml && res.cardHtml.trim()) {
            if (!feedContainer.querySelector('.js-post-card')) {
              feedContainer.innerHTML = '';
            }
            const temp = document.createElement('div');
            temp.innerHTML = res.cardHtml;
            const newNodes = Array.from(temp.children);
            if (newNodes.length) {
              feedContainer.prepend(...newNodes);
              if (typeof Plyr !== 'undefined') {
                newNodes.forEach((node) => {
                  node.querySelectorAll('.player-html').forEach((v) => {
                    try { new Plyr(v, { captions: { active: true } }); } catch { }
                  });
                });
              }
              initLightboxes();
              hydrateMissingVideoPosters(feedContainer);
              if (typeof bootstrap !== 'undefined' && bootstrap.Popover) {
                newNodes.forEach((node) => {
                  node.querySelectorAll('[data-bs-toggle="popover"]').forEach((pEl) => {
                    try { new bootstrap.Popover(pEl); } catch { }
                  });
                });
              }
            }
            showToast('Post published!', 'success');
          } else {
            showToast('Post published!', 'success');
            setTimeout(() => location.reload(), 400);
          }
        } catch (err) {
          showToast(err.message, 'danger');
        } finally {
          if (submitBtn) submitBtn.disabled = false;
        }
        return;
    }

    // Comment Submit
    const commentForm = e.target.closest('.js-comment-form');
    if (commentForm) {
      e.preventDefault();
      const textarea = commentForm.querySelector('textarea[name="content"]');
      const content = textarea?.value?.trim();
      if (!content) return;
      const postId = commentForm.dataset.postId;
      try {
        const res = await apiFetch(`/api/posts/${postId}/comments`, {
          method: 'POST',
          body: JSON.stringify({ content }),
        });
        textarea.value = '';
        textarea.style.height = '';
        const card = commentForm.closest('.js-post-card');
        const cntEl = card?.querySelector('.js-comment-count');
        if (cntEl) cntEl.textContent = String(parseInt(cntEl.textContent || '0', 10) + 1);
        const list = card?.querySelector('.js-comment-list') || commentForm.closest('.card-body')?.querySelector('.js-comment-list');
        if (list && res.comment) {
          list.querySelector('.js-no-comments')?.remove();
          list.insertAdjacentHTML('afterbegin', renderCommentHtml(res.comment, postId));
        }
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Nested Comment Reply Submit
    const replyForm = e.target.closest('.js-comment-reply-form');
    if (replyForm) {
      e.preventDefault();
      const textarea = replyForm.querySelector('textarea[name="content"]');
      const content = textarea?.value?.trim();
      if (!content) return;
      const postId = replyForm.dataset.postId;
      const parentCommentId = replyForm.dataset.parentId;
      try {
        const res = await apiFetch(`/api/posts/${postId}/comments`, {
          method: 'POST',
          body: JSON.stringify({ content, parentCommentId }),
        });
        const card = replyForm.closest('.js-post-card');
        const cntEl = card?.querySelector('.js-comment-count');
        if (cntEl) cntEl.textContent = String(parseInt(cntEl.textContent || '0', 10) + 1);
        const parentItem = replyForm.closest('.comment-item');
        if (parentItem && res.comment) {
          let nestedUl = parentItem.querySelector('.comment-item-nested');
          if (!nestedUl) {
            nestedUl = document.createElement('ul');
            nestedUl.className = 'comment-item-nested list-unstyled';
            parentItem.appendChild(nestedUl);
          }
          const r = res.comment;
          const rname = [r.authorId?.firstName, r.authorId?.lastName].filter(Boolean).join(' ') || 'Member';
          nestedUl.insertAdjacentHTML(
            'beforeend',
            `<li class="comment-item" data-comment-id="${escapeHtml(r._id)}"><div class="d-flex"><div class="avatar avatar-xs"><a href="/u/${escapeHtml(r.authorId?.username || 'member')}"><img alt="" class="avatar-img rounded-circle" src="${escapeHtml(r.authorId?.avatarUrl || '/images/avatar/06.jpg')}"/></a></div><div class="ms-2"><div class="bg-light p-3 rounded"><div class="d-flex justify-content-between"><h6 class="mb-1"><a href="/u/${escapeHtml(r.authorId?.username || 'member')}">${escapeHtml(rname)}${verifiedTickHtml(r.authorId)}</a></h6><small class="ms-2">Just now</small></div><p class="small mb-0">${escapeHtml(r.content)}</p></div></div></div></li>`
          );
        }
        replyForm.remove();
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Private DM Reply to a Comment (Ad / Post Creator -> Commenter DM)
    const privForm = e.target.closest('.js-comment-private-form');
    if (privForm) {
      e.preventDefault();
      const textarea = privForm.querySelector('textarea[name="message"]');
      const message = textarea?.value?.trim();
      if (!message) return;
      try {
        await apiFetch('/api/ads/reply-privately', {
          method: 'POST',
          body: JSON.stringify({
            postId: privForm.dataset.postId,
            commentId: privForm.dataset.commentId,
            recipientId: privForm.dataset.recipientId,
            message,
          }),
        });
        const rname = privForm.dataset.recipientName || 'member';
        privForm.remove();
        showToast(`Private message sent to ${rname}!`, 'success');
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Edit Post Submit
    const editForm = e.target.closest('.js-edit-post-form');
    if (editForm) {
      e.preventDefault();
      const postId = document.getElementById('editPostId').value;
      const content = document.getElementById('editPostContent').value;
      try {
        await apiFetch(`/api/posts/${postId}`, { method: 'PATCH', body: JSON.stringify({ content }) });
        showToast('Post updated.', 'success');
        setTimeout(() => location.reload(), 300);
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Share Post / Event to News Feed Submit (optional caption)
    const shareFeedForm = e.target.closest('.js-share-feed-submit');
    if (shareFeedForm) {
      e.preventDefault();
      const btn = document.getElementById('shareFeedSubmitBtn');
      if (btn) btn.disabled = true;
      const fd = new FormData(shareFeedForm);
      const repostOfId = String(fd.get('repostOfId') || '').trim() || null;
      const eventId = String(fd.get('eventId') || '').trim() || null;
      const content = String(fd.get('content') || '').trim();
      const audience = String(fd.get('audience') || 'public');
      try {
        await apiFetch('/api/posts', {
          method: 'POST',
          body: JSON.stringify({ type: 'repost', repostOfId, eventId, content, audience }),
        });
        if (repostOfId) {
          document.querySelectorAll(`.js-post-card[data-post-id="${repostOfId}"] .js-share-count`).forEach((el) => {
            el.textContent = String(parseInt(el.textContent || '0', 10) + 1);
          });
        }
        bootstrap.Modal.getInstance(document.getElementById('modalShareToFeed'))?.hide();
        showToast('Shared to your News Feed!', 'success');
        if (document.getElementById('feedContainer')) {
          setTimeout(() => location.reload(), 350);
        }
      } catch (err) {
        showToast(err.message, 'danger');
      } finally {
        if (btn) btn.disabled = false;
      }
      return;
    }

    // Send Post / Event via Direct Message Submit
    const sendDmForm = e.target.closest('.js-send-dm-submit');
    if (sendDmForm) {
      e.preventDefault();
      const btn = document.getElementById('dmShareSubmitBtn');
      const recipients = Array.from(sendDmForm.querySelectorAll('input[name="dmRecipientIds"]:checked')).map((el) => el.value);
      if (!recipients.length) {
        showToast('Select at least one person.', 'warning');
        return;
      }
      const postId = document.getElementById('dmSharePostId')?.value || null;
      const shareUrl = document.getElementById('dmShareUrl')?.value || '';
      const note = document.getElementById('dmShareNoteInput')?.value?.trim() || '';
      const snippet = document.getElementById('dmSharePreviewSnippet')?.textContent || '';
      const fullLink = shareUrl ? new URL(shareUrl, location.origin).href : '';
      const bodyText = note
        ? `${note}${fullLink ? '\n' + fullLink : ''}`
        : (postId ? (snippet ? `Shared a post: "${snippet}"` : 'Shared a post') : `Check out this event: ${snippet} ${fullLink}`.trim());

      if (btn) btn.disabled = true;
      try {
        for (const rid of recipients) {
          const convRes = await apiFetch('/api/conversations/direct', {
            method: 'POST',
            body: JSON.stringify({ recipientId: rid }),
          });
          const convId = convRes.conversation?._id;
          if (convId) {
            await apiFetch(`/api/conversations/${convId}/messages`, {
              method: 'POST',
              body: JSON.stringify({ body: bodyText, sharedPostId: postId || null }),
            });
          }
        }
        bootstrap.Modal.getInstance(document.getElementById('modalSendViaDM'))?.hide();
        showToast(`Sent to ${recipients.length} recipient${recipients.length > 1 ? 's' : ''}!`, 'success');
      } catch (err) {
        showToast(err.message, 'danger');
      } finally {
        if (btn) btn.disabled = false;
      }
      return;
    }

    // Story viewers list + story item delete (inside Zuck viewer & My Stories modal)
    const viewStoryBtn = e.target.closest('.js-open-story-viewers');
    if (viewStoryBtn) {
      e.preventDefault();
      e.stopPropagation();
      const { storyId, itemId } = viewStoryBtn.dataset;
      if (storyId && itemId && typeof window.openStoryViewersModal === 'function') {
        window.openStoryViewersModal(storyId, itemId);
      }
      return;
    }
    const delStoryBtn = e.target.closest('.js-delete-story-slide');
    if (delStoryBtn) {
      e.preventDefault();
      e.stopPropagation();
      const { storyId, itemId } = delStoryBtn.dataset;
      if (!storyId || !itemId) return;
      if (!window.confirm('Delete this status now?')) return;
      try {
        await apiFetch(`/api/stories/${encodeURIComponent(storyId)}/items/${encodeURIComponent(itemId)}`, { method: 'DELETE' });
        showToast('Status deleted.', 'success');
        document.querySelector('#zuck-modal .close')?.click();
        if (typeof window.refreshMyActiveStories === 'function') window.refreshMyActiveStories();
        if (typeof window.reloadSocialStories === 'function') window.reloadSocialStories();
        else location.reload();
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Story Submit
    const storyForm = e.target.closest('.js-story-create-form');
    if (storyForm) {
      e.preventDefault();
      const dz = storyForm.querySelector('.js-r2-dropzone');
      const media = dz?._uploadedMedia?.[0] || storyForm._quickUploadedMedia;
      if (!media) {
        showToast('Please select a photo or video and wait for upload to finish.', 'warning');
        return;
      }
      const fd = new FormData(storyForm);
      try {
        await apiFetch('/api/stories', {
          method: 'POST',
          body: JSON.stringify({
            assetId: media.assetId,
            url: media.url,
            previewUrl: media.thumbUrl || media.url,
            durationSec: media.durationSec || ((media.mimeType || '').startsWith('video/') ? 15 : 5),
            type: (media.mimeType || '').startsWith('video/') ? 'video' : 'photo',
            link: fd.get('link') || '',
            linkText: fd.get('linkText') || '',
          }),
        });
        showToast('Story published!', 'success');
        setTimeout(() => location.reload(), 400);
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // Event Submit (with cover photo upload & full metadata)
    const eventForm = e.target.closest('.js-event-create-form');
    if (eventForm) {
      e.preventDefault();
      const submitBtn = eventForm.querySelector('#createEventSubmitBtn, button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      const fd = new FormData(eventForm);
      const dz = eventForm.querySelector('.js-r2-dropzone');
      const coverInp = eventForm.querySelector('#createEventCoverFile');
      try {
        let coverUrl = '';
        if (coverInp?.files?.[0]) {
          const up = await uploadFileToR2(coverInp.files[0], 'event');
          coverUrl = up.url;
        }
        const entryFeeLabel = String(fd.get('entryFeeLabel') || 'Free');
        const ticketPrice = String(fd.get('ticketPrice') || '').trim() || (entryFeeLabel === 'Free' ? 'Free' : '');
        const evType = String(fd.get('eventTypeLabel') || 'Public');
        const isOnline = Boolean(eventForm.querySelector('[name="isOnline"]')?.checked) || evType === 'Online';
        const gLat = Number(fd.get('geoLat'));
        const gLng = Number(fd.get('geoLng'));
        const geo = (Number.isFinite(gLat) && Number.isFinite(gLng) && (Math.abs(gLat) > 0.001 || Math.abs(gLng) > 0.001))
          ? {
              lat: gLat,
              lng: gLng,
              label: String(fd.get('location') || ''),
              city: String(fd.get('geoCity') || ''),
              state: String(fd.get('geoState') || ''),
              country: String(fd.get('geoCountry') || ''),
              postcode: String(fd.get('geoPostcode') || ''),
              source: 'manual',
            }
          : null;
        const res = await apiFetch('/api/events', {
          method: 'POST',
          body: JSON.stringify({
            title: fd.get('title'),
            category: fd.get('category') || 'General',
            description: fd.get('description'),
            startDate: fd.get('startDate'),
            startTime: fd.get('startTime'),
            durationText: fd.get('durationText'),
            eventTypeLabel: evType,
            entryFeeLabel,
            ticketPrice,
            organizerName: fd.get('organizerName') || '',
            location: fd.get('location'),
            ...(geo ? { geo } : {}),
            isOnline,
            guestEmail: fd.get('guestEmail'),
            coverUrl,
            attachments: dz?._uploadedMedia || [],
          }),
        });
        showToast('Event created!', 'success');
        window.location.href = res.redirect || '/events';
      } catch (err) {
        showToast(err.message, 'danger');
        if (submitBtn) submitBtn.disabled = false;
      }
      return;
    }

    // Report Submit
    const reportForm = e.target.closest('.js-report-form');
    if (reportForm) {
      e.preventDefault();
      const fd = new FormData(reportForm);
      const submitBtn = reportForm.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      try {
        await apiFetch('/api/reports', {
          method: 'POST',
          body: JSON.stringify(Object.fromEntries(fd.entries())),
        });
        bootstrap.Modal.getInstance(document.getElementById('modalReportContent'))?.hide();
        reportForm.reset();
        showToast('Report submitted. Moderators have been notified.', 'success');
      } catch (err) {
        showToast(err.message, 'danger');
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
      return;
    }

    // Floating Chat Toast Send
    if (e.target.id === 'chatToastForm') {
      e.preventDefault();
      const convId = document.getElementById('chatToastConvId').value;
      const input = document.getElementById('chatToastInput');
      const fileInp = document.getElementById('chatToastFileInput');
      const prevEl = document.getElementById('chatToastAttachmentPreview');
      if (!convId) return;
      try {
        const attachments = [];
        if (fileInp?.files?.[0]) {
          const fObj = fileInp.files[0];
          const err = validateChatAttachment(fObj);
          if (err) { showToast(err, 'warning'); return; }
          const up = await uploadFileToR2(fObj, 'chat');
          attachments.push({ assetId: up.assetId, url: up.url, name: fObj.name, mimeType: up.mimeType, sizeBytes: fObj.size });
          fileInp.value = '';
          if (prevEl) { prevEl.innerHTML = ''; prevEl.classList.add('d-none'); }
        }
        const body = input.value.trim();
        if (!body && !attachments.length) return;
        const res = await apiFetch(`/api/conversations/${convId}/messages`, {
          method: 'POST',
          body: JSON.stringify({ body, attachments }),
        });
        input.value = '';
        input.style.height = '';
        appendToastMessage(res.message);
      } catch (err) {
        showToast(err.message, 'danger');
      }
      return;
    }

    // New Message / Member Selection Compose Form Submit
    if (e.target.id === 'chatComposeForm') {
      e.preventDefault();
      if (!composeRecipients.length) {
        showToast('Select at least one member in the "To" field.', 'warning');
        document.getElementById('newChatMemberSearch')?.focus();
        return;
      }
      const msgInp = document.getElementById('newChatMessageInput');
      const fileInp = document.getElementById('newChatFileInput');
      const groupTitle = document.getElementById('newChatGroupTitle')?.value?.trim() || '';
      try {
        let conv = null;
        if (composeRecipients.length === 1) {
          const res = await apiFetch('/api/conversations/direct', {
            method: 'POST',
            body: JSON.stringify({ recipientId: composeRecipients[0]._id }),
          });
          conv = res.conversation;
        } else {
          const res = await apiFetch('/api/conversations/group', {
            method: 'POST',
            body: JSON.stringify({
              participantIds: composeRecipients.map((r) => r._id),
              title: groupTitle || composeRecipients.map((r) => r.fullName.split(' ')[0]).join(', '),
            }),
          });
          conv = res.conversation;
        }
        if (!conv?._id) throw new Error('Could not create conversation.');

        const attachments = [];
        if (fileInp?.files?.[0]) {
          const fObj = fileInp.files[0];
          const err = validateChatAttachment(fObj);
          if (err) { showToast(err, 'warning'); return; }
          const up = await uploadFileToR2(fObj, 'chat');
          attachments.push({ assetId: up.assetId, url: up.url, name: fObj.name, mimeType: up.mimeType, sizeBytes: fObj.size });
          fileInp.value = '';
          const pEl = document.getElementById('newChatAttachPreview');
          if (pEl) { pEl.innerHTML = ''; pEl.classList.add('d-none'); }
        }
        const body = msgInp?.value?.trim() || '';
        if (body || attachments.length) {
          await apiFetch(`/api/conversations/${conv._id}/messages`, {
            method: 'POST',
            body: JSON.stringify({ body, attachments }),
          });
        }
        if (msgInp) {
          msgInp.value = '';
          msgInp.style.height = '';
        }
        bootstrap.Toast.getInstance(document.getElementById('chatToastCompose'))?.hide();

        if (location.pathname.startsWith('/messaging')) {
          window.location.href = `/messaging?conv=${encodeURIComponent(conv._id)}`;
          return;
        }

        const toastEl = document.getElementById('chatToast');
        if (toastEl) {
          const title = conv.title || composeRecipients.map((r) => r.fullName).join(', ');
          document.getElementById('chatToastConvId').value = conv._id;
          const peerInput = document.getElementById('chatToastPeerId');
          if (peerInput) peerInput.value = composeRecipients.length === 1 ? composeRecipients[0]._id : '';
          document.getElementById('chatToastTitle').textContent = title;
          document.getElementById('chatToastAvatar').src = composeRecipients[0]?.avatarUrl || '/images/avatar/01.jpg';
          new bootstrap.Toast(toastEl).show();
          loadChatToastMessages(conv._id);
        }
      } catch (err) {
        showToast(err.message, 'danger');
      }
    }
  });

  // Floating Chat New Message Recipient Picker State
  let composeRecipients = [];

  function openNewChatCompose(forceGroup = false) {
    const el = document.getElementById('chatToastCompose');
    if (!el) return;
    composeRecipients = [];
    renderComposeChips();
    document.querySelectorAll('#newChatMemberDropdown .js-pick-chat-member').forEach((btn) => btn.classList.remove('d-none'));
    const heading = document.getElementById('chatComposeHeading');
    if (heading) heading.textContent = forceGroup ? 'Create a group chat' : 'New message';
    const gWrap = document.getElementById('newChatGroupTitleWrap');
    if (gWrap) gWrap.classList.toggle('d-none', !forceGroup);
    const searchInp = document.getElementById('newChatMemberSearch');
    if (searchInp) searchInp.value = '';
    if (window.innerWidth < 768) {
      const activeToastEl = document.getElementById('chatToast');
      if (activeToastEl) bootstrap.Toast.getInstance(activeToastEl)?.hide();
    }
    new bootstrap.Toast(el).show();
    setTimeout(() => searchInp?.focus(), 120);
  }

  function addComposeRecipient(user) {
    if (!user?._id || composeRecipients.some((u) => String(u._id) === String(user._id))) return;
    composeRecipients.push(user);
    renderComposeChips();
    const searchInp = document.getElementById('newChatMemberSearch');
    if (searchInp) {
      searchInp.value = '';
      searchInp.focus();
    }
    const dd = document.getElementById('newChatMemberDropdown');
    if (dd) {
      dd.querySelectorAll('.js-pick-chat-member').forEach((btn) => {
        const picked = composeRecipients.some((u) => String(u._id) === String(btn.dataset.userId));
        btn.classList.toggle('d-none', picked);
      });
    }
  }

  function removeComposeRecipient(userId) {
    composeRecipients = composeRecipients.filter((u) => String(u._id) !== String(userId));
    renderComposeChips();
    const dd = document.getElementById('newChatMemberDropdown');
    if (dd) {
      dd.querySelectorAll('.js-pick-chat-member').forEach((btn) => {
        const picked = composeRecipients.some((u) => String(u._id) === String(btn.dataset.userId));
        btn.classList.toggle('d-none', picked);
      });
    }
  }

  function renderComposeChips() {
    const wrap = document.getElementById('newChatSelectedChips');
    const gWrap = document.getElementById('newChatGroupTitleWrap');
    if (wrap) {
      wrap.innerHTML = composeRecipients
        .map(
          (u) =>
            `<span class="badge bg-primary bg-opacity-10 text-primary d-inline-flex align-items-center gap-1 py-1 px-2">${escapeHtml(u.fullName)} <a href="#" class="text-primary js-remove-chat-chip text-decoration-none" data-user-id="${escapeHtml(u._id)}">×</a></span>`
        )
        .join('');
    }
    if (gWrap) gWrap.classList.toggle('d-none', composeRecipients.length < 2);
  }

  function wireFloatingChatControls() {
    document.getElementById('drawerChatSearch')?.addEventListener('input', function () {
      const q = this.value.trim().toLowerCase();
      document.querySelectorAll('#drawerChatList li[data-search-title]').forEach((li) => {
        li.style.display = !q || (li.dataset.searchTitle || '').includes(q) ? '' : 'none';
      });
    });

    const memberInp = document.getElementById('newChatMemberSearch');
    const memberDd = document.getElementById('newChatMemberDropdown');
    let searchTimer = null;
    if (memberInp && memberDd) {
      const renderMemberMatches = (users) => {
        const filtered = (users || []).filter((u) => !composeRecipients.some((s) => String(s._id) === String(u._id)));
        if (!filtered.length) {
          memberDd.innerHTML = '<div class="list-group-item border-0 small text-secondary text-center py-3">No matching members found.</div>';
        } else {
          memberDd.innerHTML = filtered
            .map(
              (u) =>
                `<button type="button" class="list-group-item list-group-item-action border-0 d-flex align-items-center gap-2 rounded py-2 px-2 js-pick-chat-member" data-user-id="${escapeHtml(u._id)}" data-name="${escapeHtml(u.fullName)}" data-avatar="${escapeHtml(u.avatarUrl || '/images/avatar/01.jpg')}"><img src="${escapeHtml(u.avatarUrl || '/images/avatar/01.jpg')}" alt="" class="avatar-img rounded-circle" style="width:30px;height:30px;object-fit:cover;"/><span class="fw-semibold text-truncate" style="font-size:0.95rem;">${escapeHtml(u.fullName)}${verifiedTickHtml(u)}</span><span class="small text-secondary ms-auto">@${escapeHtml(u.username)}</span></button>`
            )
            .join('');
        }
      };

      memberInp.addEventListener('input', () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(async () => {
          try {
            const res = await apiFetch(`/api/messaging/contacts?q=${encodeURIComponent(memberInp.value.trim())}`);
            renderMemberMatches(res.users || []);
          } catch {
            // keep static suggestions if offline
          }
        }, 160);
      });
    }

    document.getElementById('chatToastFileInput')?.addEventListener('change', function () {
      const f = this.files?.[0];
      const prev = document.getElementById('chatToastAttachmentPreview');
      if (!f) {
        if (prev) { prev.innerHTML = ''; prev.classList.add('d-none'); }
        return;
      }
      const err = validateChatAttachment(f);
      if (err) {
        this.value = '';
        if (prev) { prev.innerHTML = ''; prev.classList.add('d-none'); }
        showToast(err, 'warning');
        return;
      }
      renderChatAttachmentPreview(f, prev, this);
    });

    document.getElementById('newChatFileInput')?.addEventListener('change', function () {
      const f = this.files?.[0];
      const prev = document.getElementById('newChatAttachPreview');
      if (!f) {
        if (prev) { prev.innerHTML = ''; prev.classList.add('d-none'); }
        return;
      }
      const err = validateChatAttachment(f);
      if (err) {
        this.value = '';
        if (prev) { prev.innerHTML = ''; prev.classList.add('d-none'); }
        showToast(err, 'warning');
        return;
      }
      renderChatAttachmentPreview(f, prev, this);
    });

    document.getElementById('createEventCoverFile')?.addEventListener('change', function () {
      const f = this.files?.[0];
      const prev = document.getElementById('createEventCoverPreview');
      if (f && prev) prev.src = URL.createObjectURL(f);
    });

    document.getElementById('dmShareSearchInput')?.addEventListener('input', function () {
      const q = this.value.trim().toLowerCase();
      document.querySelectorAll('#dmShareContactsList .js-dm-contact-row').forEach((row) => {
        row.style.display = !q || (row.dataset.name || '').includes(q) ? '' : 'none';
      });
    });

    let lastToastTyping = 0;
    document.getElementById('chatToastInput')?.addEventListener('input', () => {
      const convId = document.getElementById('chatToastConvId')?.value;
      if (!convId || Date.now() - lastToastTyping < 2000) return;
      lastToastTyping = Date.now();
      apiFetch('/api/messaging/typing', {
        method: 'POST',
        body: JSON.stringify({ conversationId: convId, isTyping: true }),
      }).catch(() => { });
    });
  }

  function formatFileSize(bytes) {
    const b = Number(bytes) || 0;
    if (b >= 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
    if (b >= 1024) return `${Math.round(b / 1024)} KB`;
    return `${b} B`;
  }

  function validateChatAttachment(file) {
    if (!file) return 'No file selected.';
    const cfg = window.__CHAT_CONFIG__ || { allowOtherFileTypes: false, maxChatFileMb: 5 };
    const maxMb = Math.max(1, Number(cfg.maxChatFileMb) || 5);
    const mime = String(file.type || '').toLowerCase();
    const isImage = mime.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(file.name || '');
    if (!cfg.allowOtherFileTypes && !isImage) {
      return 'Only image attachments are currently enabled in chat.';
    }
    if (file.size > maxMb * 1024 * 1024) {
      return `File is too large (${formatFileSize(file.size)}). Maximum allowed in chat is ${maxMb} MB.`;
    }
    return null;
  }

  function renderChatAttachmentPreview(file, previewEl, inputEl) {
    if (!previewEl) return;
    if (!file) {
      previewEl.innerHTML = '';
      previewEl.classList.add('d-none');
      return;
    }
    const isImg = String(file.type || '').startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(file.name || '');
    const objUrl = isImg ? URL.createObjectURL(file) : '';
    const thumbHtml = isImg
      ? `<img src="${objUrl}" alt="Preview" class="rounded flex-shrink-0 border" style="width:48px;height:48px;object-fit:cover;"/>`
      : `<div class="rounded bg-mode border d-flex align-items-center justify-content-center flex-shrink-0" style="width:48px;height:48px;"><i class="bi bi-file-earmark-text fs-5 text-primary"></i></div>`;

    previewEl.innerHTML = `
      <div class="d-flex align-items-center gap-2 p-2 rounded border bg-light mb-2">
        ${thumbHtml}
        <div class="flex-grow-1 overflow-hidden" style="min-width:0;">
          <div class="small fw-semibold text-truncate text-body">${escapeHtml(file.name || 'Attachment')}</div>
          <div class="smaller text-secondary">${formatFileSize(file.size)} · Ready to send</div>
        </div>
        <button type="button" class="btn btn-xs btn-danger-soft flex-shrink-0 js-clear-chat-attach" aria-label="Remove attachment" title="Remove">
          <i class="bi bi-x-lg"></i>
        </button>
      </div>`;
    previewEl.classList.remove('d-none');
    previewEl.querySelector('.js-clear-chat-attach')?.addEventListener('click', () => {
      if (inputEl) inputEl.value = '';
      if (objUrl) URL.revokeObjectURL(objUrl);
      previewEl.innerHTML = '';
      previewEl.classList.add('d-none');
    });
  }

  let attCounter = 0;
  function renderChatMessageAttachments(attachments, galleryId, mine) {
    if (!Array.isArray(attachments) || !attachments.length) return '';
    return attachments.map((a) => {
      const url = escapeHtml(a.url || '');
      const name = escapeHtml(a.name || 'Attachment');
      const mime = String(a.mimeType || '').toLowerCase();
      const isImg = mime.startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(a.url || '');
      if (isImg) {
        return `<div class="mt-2"><a href="${url}" data-glightbox="type: image" data-gallery="chat-${escapeHtml(galleryId)}" class="d-inline-block"><img alt="${name}" class="rounded img-fluid border" style="max-height:200px;object-fit:cover;cursor:zoom-in;" src="${url}" loading="lazy"/></a></div>`;
      }
      const cid = `chat-att-${++attCounter}`;
      const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov)$/i.test(a.url || '');
      const isAudio = mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a)$/i.test(a.url || '');
      const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(a.url || '');
      const bodyViewer = isVideo
        ? `<video controls class="w-100 rounded mt-2" style="max-height:220px;"><source src="${url}" type="${escapeHtml(mime || 'video/mp4')}"/></video>`
        : isAudio
          ? `<audio controls class="w-100 mt-2"><source src="${url}" type="${escapeHtml(mime || 'audio/mpeg')}"/></audio>`
          : isPdf
            ? `<iframe src="${url}" class="w-100 rounded border mt-2 bg-white" style="height:240px;" title="${name}"></iframe>`
            : `<div class="small mt-2 p-2 rounded bg-mode text-body border"><i class="bi bi-file-earmark me-1"></i>${name} <a href="${url}" target="_blank" download class="ms-2 fw-semibold">Download</a></div>`;
      return `<div class="mt-2 p-2 rounded border ${mine ? 'bg-white text-body' : 'bg-mode text-body'} text-start" style="min-width:200px;">
        <div class="d-flex align-items-center justify-content-between gap-2">
          <div class="d-flex align-items-center gap-1 overflow-hidden" style="min-width:0;">
            <i class="bi ${isPdf ? 'bi-file-earmark-pdf text-danger' : isVideo ? 'bi-file-earmark-play text-info' : 'bi-paperclip text-primary'} flex-shrink-0"></i>
            <span class="smaller fw-semibold text-truncate">${name}</span>
          </div>
          <div class="d-flex align-items-center gap-1 flex-shrink-0">
            <button type="button" class="btn btn-xs btn-primary-soft py-0 px-2" data-bs-toggle="collapse" data-bs-target="#${cid}">Open / Collapse</button>
            <a href="${url}" target="_blank" download class="btn btn-xs btn-light py-0 px-1" title="Download"><i class="bi bi-download"></i></a>
          </div>
        </div>
        <div class="collapse" id="${cid}">
          ${bodyViewer}
          <div class="text-end mt-1"><button type="button" class="btn btn-xs btn-link text-secondary p-0" data-bs-toggle="collapse" data-bs-target="#${cid}">Collapse</button></div>
        </div>
      </div>`;
    }).join('');
  }

  function renderSharedPostCardHtml(sharedPost, mine) {
    if (!sharedPost || typeof sharedPost !== 'object') return '';
    const author = sharedPost.authorId
      ? `${sharedPost.authorId.firstName || ''} ${sharedPost.authorId.lastName || ''}`.trim() || 'Shared Post'
      : 'Shared Post';
    const av = sharedPost.authorId?.avatarUrl || '/images/avatar/placeholder.jpg';
    const title = sharedPost.title ? `<div class="small fw-semibold mb-1 text-body" style="white-space:normal;">${escapeHtml(sharedPost.title)}</div>` : '';
    const bodyText = sharedPost.content
      ? `<div class="smaller text-secondary mb-2" style="white-space:normal; word-break:break-word;">${escapeHtml(sharedPost.content)}</div>`
      : '';
    const thumbUrl = sharedPost.media && sharedPost.media[0] ? (sharedPost.media[0].thumbUrl || sharedPost.media[0].url) : '';
    const imgHtml = thumbUrl
      ? `<img src="${escapeHtml(thumbUrl)}" alt="Shared post" class="rounded w-100 mb-2 border" style="max-height:130px;object-fit:cover;"/>`
      : '';
    const pollHtml = (!bodyText && sharedPost.poll && sharedPost.poll.question)
      ? `<div class="smaller text-primary mb-1" style="white-space:normal;"><i class="bi bi-bar-chart-fill me-1"></i>${escapeHtml(sharedPost.poll.question)}</div>`
      : '';

    return `<a href="/posts/${escapeHtml(sharedPost._id)}" class="d-block mt-2 p-2 rounded border ${mine ? 'bg-white text-body' : 'bg-mode text-body'} text-decoration-none text-start" style="min-width:190px; white-space:normal;">
      <div class="d-flex align-items-center gap-2 mb-1">
        <img src="${escapeHtml(av)}" alt="" class="rounded-circle flex-shrink-0" style="width:20px;height:20px;object-fit:cover;"/>
        <span class="smaller fw-semibold text-truncate text-body">${escapeHtml(author)}</span>
      </div>
      ${imgHtml}${title}${bodyText}${pollHtml}
      <div class="smaller text-primary fw-semibold mt-1">View shared post <i class="bi bi-arrow-right-short"></i></div>
    </a>`;
  }

  function resolveMessageTranslationHtml(m, mine) {
    const rawBody = String(m.body || '');
    if (!rawBody) return '';
    const viewerLang = (window.__VIEWER_LANG__ || 'en').toLowerCase().startsWith('fr') ? 'fr' : 'en';
    const i18n = window.__I18N__ || {};
    let isTranslated = Boolean(m._translation && m._translation.isTranslated);
    let displayBody = isTranslated ? m._translation.displayText : rawBody;
    let label = isTranslated ? m._translation.label : '';

    if (!isTranslated && m.detectedLang && m.translations && m.translations[viewerLang]) {
      const src = String(m.detectedLang).toLowerCase().slice(0, 2);
      const transText = String(m.translations[viewerLang] || '').trim();
      if (src && src !== viewerLang && transText && transText.toLowerCase() !== rawBody.trim().toLowerCase()) {
        isTranslated = true;
        displayBody = transText;
        label = viewerLang === 'fr'
          ? (i18n.translatedFromEn || 'Traduit de l’anglais')
          : (i18n.translatedFromFr || 'Translated from French');
      }
    }

    if (!isTranslated) {
      return `<div style="white-space: pre-wrap;">${escapeHtml(rawBody)}</div>`;
    }
    const linkCls = mine ? 'text-white opacity-75' : 'text-secondary';
    return `<div class="js-trans-body" style="white-space: pre-wrap;" data-translated="${escapeHtml(displayBody)}" data-original="${escapeHtml(rawBody)}" data-state="translated">${escapeHtml(displayBody)}</div>
      <div class="smaller mt-1 fst-italic opacity-75" style="font-size:0.72rem; white-space:normal;">
        <i class="bi bi-translate me-1"></i>${escapeHtml(label)} · <a href="#" class="text-decoration-underline ${linkCls} js-toggle-trans">${escapeHtml(i18n.seeOriginal || 'See original')}</a>
      </div>`;
  }

  function initLightboxes() {
    if (typeof GLightbox !== 'undefined') {
      try { GLightbox({ selector: '*[data-glightbox]' }); } catch { }
    }
  }

  async function loadChatToastMessages(convId) {
    const box = document.getElementById('chatToastMessages');
    if (!box) return;
    try {
      const data = await apiFetch(`/api/conversations/${convId}/messages`);
      window.__lastToastParticipants = data.participants || [];
      box.innerHTML = '';
      box._lastToastMeta = null;
      (data.messages || []).forEach(appendToastMessage);
      box.scrollTop = box.scrollHeight;
      subscribeConversationChannel(convId);
    } catch {
      box.innerHTML = '<div class="small text-secondary text-center">Unable to load messages.</div>';
    }
  }

  function appendToastMessage(msg) {
    const box = document.getElementById('chatToastMessages');
    if (!box || !msg) return;
    const mine = String(msg.senderId?._id || msg.senderId) === String(currentUserId);
    const senderKey = String(msg.senderId?._id || msg.senderId || (mine ? currentUserId : 'other'));
    const convId = document.getElementById('chatToastConvId')?.value || 'toast';
    const wrap = document.createElement('div');
    wrap.className = mine ? 'd-flex justify-content-end text-end mb-1' : 'd-flex mb-1';
    const attachHtml = renderChatMessageAttachments(msg.attachments || [], convId, mine);
    const sharedPost = msg.sharedPostId && typeof msg.sharedPostId === 'object' ? msg.sharedPostId : null;
    const sharedHtml = sharedPost ? renderSharedPostCardHtml(sharedPost, mine) : '';
    const textHtml = resolveMessageTranslationHtml(msg, mine);
    const t = msg.createdAt ? formatLocalShortTime(msg.createdAt) : '';
    const dayKey = msg.createdAt ? formatLocalShortDate(msg.createdAt) : '';
    const timeKey = `${dayKey}_${t}`;
    const prevMeta = box._lastToastMeta;
    if (prevMeta && prevMeta.senderKey === senderKey && prevMeta.timeKey === timeKey && prevMeta.el) {
      prevMeta.el.querySelector('.js-toast-time-row')?.classList.add('d-none');
    }
    const readSet = new Set((msg.readBy || []).map((id) => String(id?._id || id)));
    const toastParticipants = window.__lastToastParticipants || [];
    const others = toastParticipants.filter((p) => String(p._id) !== String(currentUserId));
    const isRead = others.length ? others.every((p) => readSet.has(String(p._id))) : readSet.size > 1;
    wrap.innerHTML = mine
      ? `<div class="d-flex flex-column align-items-end" style="max-width: 85%; min-width: 0;"><div class="bg-primary text-white p-2 px-3 rounded-2 small text-break text-start">${textHtml}${attachHtml}${sharedHtml}</div><div class="d-flex my-1 small text-secondary align-items-center js-toast-time-row" style="font-size:0.7rem;">${t}<span class="ms-1"><i class="fa-solid ${isRead ? 'fa-check-double text-info' : 'fa-check'}"></i></span></div></div>`
      : `<div class="d-flex flex-column align-items-start" style="max-width: 85%; min-width: 0;"><div class="bg-light text-body p-2 px-3 rounded-2 small text-break">${textHtml}${attachHtml}${sharedHtml}</div><div class="small text-secondary my-1 js-toast-time-row" style="font-size:0.7rem;">${t}</div></div>`;
    box.appendChild(wrap);
    box._lastToastMeta = { senderKey, timeKey, el: wrap };
    initLightboxes();
    box.scrollTop = box.scrollHeight;
  }

  // Pusher Real-Time Initialization + Polling Fallback
  let pusherInstance = null;
  const subscribedConvs = new Set();

  function subscribeConversationChannel(convId) {
    if (!pusherInstance || !convId || subscribedConvs.has(convId)) return;
    subscribedConvs.add(convId);
    const ch = pusherInstance.subscribe(`private-conversation-${convId}`);
    ch.bind('message:new', (payload) => {
      if (document.getElementById('chatToastConvId')?.value === payload.conversationId) {
        if (String(payload.message?.senderId?._id) !== String(currentUserId)) {
          document.getElementById('chatToastTyping')?.classList.add('d-none');
          appendToastMessage(payload.message);
        }
      }
      window.dispatchEvent(new CustomEvent('social:message:new', { detail: payload }));
    });
    ch.bind('message:typing', (payload) => {
      if (document.getElementById('chatToastConvId')?.value === payload.conversationId && String(payload.userId) !== String(currentUserId)) {
        const el = document.getElementById('chatToastTyping');
        if (el) {
          el.classList.remove('d-none');
          setTimeout(() => el.classList.add('d-none'), 3000);
        }
      }
      window.dispatchEvent(new CustomEvent('social:message:typing', { detail: payload }));
    });
    ch.bind('message:read', (payload) => {
      window.dispatchEvent(new CustomEvent('social:message:read', { detail: payload }));
    });
  }

  // WebRTC Multi-Participant Conversation Voice & Video Call Runtime
  const rtcState = {
    active: false,
    isHost: false,
    conversationId: '',
    conversationTitle: 'In Call',
    conversationAvatar: '/images/avatar/placeholder.jpg',
    callId: '',
    kind: 'audio',
    localStream: null,
    micEnabled: true,
    camEnabled: false,
    monitorSelf: false,
    audioCtx: null,
    audioMeterTimer: null,
    expanded: false,
    rosterOpen: false,
    members: new Map(), // userId -> { _id, fullName, avatarUrl, state, micEnabled, camEnabled }
    peers: new Map(),   // userId -> { pc, stream, pendingCandidates }
    pendingIncoming: null,
    pendingIceBeforeAccept: new Map(), // fromUserId -> [candidates]
    timerHandle: null,
    seconds: 0,
    fastPollHandle: null,
    ringInterval: null,
    ringCtx: null,
  };

  function formatCallDuration(secs) {
    const m = String(Math.floor(secs / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function startRingtonePulse() {
    stopRingtonePulse();
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const playTone = () => {
        try {
          if (!rtcState.ringCtx) rtcState.ringCtx = new Ctx();
          const ctx = rtcState.ringCtx;
          if (ctx.state === 'suspended') ctx.resume();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(520, ctx.currentTime);
          gain.gain.setValueAtTime(0.03, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.46);
        } catch { }
      };
      playTone();
      rtcState.ringInterval = setInterval(playTone, 2400);
    } catch { }
  }

  function stopRingtonePulse() {
    if (rtcState.ringInterval) {
      clearInterval(rtcState.ringInterval);
      rtcState.ringInterval = null;
    }
    if (rtcState.ringCtx) {
      try { rtcState.ringCtx.close(); } catch { }
      rtcState.ringCtx = null;
    }
  }

  function stopFastCallPoller() {
    if (rtcState.fastPollHandle) {
      clearInterval(rtcState.fastPollHandle);
      rtcState.fastPollHandle = null;
    }
  }

  function startFastCallPoller() {
    stopFastCallPoller();
    rtcState.fastPollHandle = setInterval(() => {
      pollCallSignalsOnce();
    }, 1000);
  }

  function sendCallSignal(opts, eventType, payload) {
    const body = typeof opts === 'object' && opts !== null
      ? { ...opts, eventType, payload }
      : { targetUserId: opts, eventType, payload };
    return apiFetch('/api/calls/signal', {
      method: 'POST',
      body: JSON.stringify(body),
    }).catch(() => ({}));
  }

  function hasLiveVideo(stream, camFlag) {
    if (!stream || camFlag === false) return false;
    const tracks = stream.getVideoTracks ? stream.getVideoTracks() : [];
    return tracks.some((t) => t.readyState === 'live' && t.enabled);
  }

  function syncLocalMonitorAudio() {
    const monEl = document.getElementById('localCallMonitorAudio');
    if (monEl) {
      if (rtcState.localStream && rtcState.monitorSelf && rtcState.micEnabled) {
        if (monEl.srcObject !== rtcState.localStream) {
          monEl.srcObject = rtcState.localStream;
        }
        monEl.muted = false;
        monEl.volume = 0.85;
        monEl.play().catch(() => {});
      } else {
        monEl.muted = true;
      }
    }
    document.querySelectorAll('.js-webrtc-toggle-monitor').forEach((btn) => {
      btn.classList.toggle('btn-primary', rtcState.monitorSelf);
      btn.classList.toggle('btn-secondary-soft', !rtcState.monitorSelf);
      btn.title = rtcState.monitorSelf ? 'Stop hearing myself' : 'Hear myself (mic monitor)';
    });
  }

  function startLocalAudioLevelMeter(stream) {
    if (rtcState.audioMeterTimer) {
      clearInterval(rtcState.audioMeterTimer);
      rtcState.audioMeterTimer = null;
    }
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx || !stream || !stream.getAudioTracks().length) return;
      if (rtcState.audioCtx) {
        try { rtcState.audioCtx.close(); } catch { }
      }
      const ctx = new Ctx();
      rtcState.audioCtx = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      rtcState.audioMeterTimer = setInterval(() => {
        const pip = document.getElementById('localCallWrap');
        if (!pip || !rtcState.active || !rtcState.micEnabled) {
          pip?.classList.remove('border-success');
          pip?.classList.add('border-light');
          return;
        }
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) sum += data[i];
        const avg = sum / data.length;
        const speaking = avg > 14;
        pip.classList.toggle('border-success', speaking);
        pip.classList.toggle('border-light', !speaking);
      }, 180);
    } catch { }
  }

  function syncLocalVideoPreview() {
    const localVid = document.getElementById('localCallVideo');
    const offCard = document.getElementById('localCallOffCard');
    const camOn = hasLiveVideo(rtcState.localStream, rtcState.camEnabled);
    if (localVid) {
      if (rtcState.localStream && localVid.srcObject !== rtcState.localStream) {
        localVid.srcObject = rtcState.localStream;
      }
      localVid.classList.toggle('d-none', !camOn);
      if (camOn) {
        localVid.muted = true;
        localVid.play().catch(() => {});
      }
    }
    if (offCard) {
      offCard.classList.toggle('d-none', camOn);
    }
    syncLocalMonitorAudio();
    document.querySelectorAll('.js-webrtc-toggle-cam').forEach((btn) => {
      btn.innerHTML = rtcState.camEnabled ? '<i class="bi bi-camera-video-fill"></i>' : '<i class="bi bi-camera-video-off-fill"></i>';
      btn.classList.toggle('btn-warning', !rtcState.camEnabled);
      btn.classList.toggle('btn-secondary-soft', rtcState.camEnabled);
    });
    document.querySelectorAll('.js-webrtc-toggle-mic').forEach((btn) => {
      btn.innerHTML = rtcState.micEnabled ? '<i class="bi bi-mic-fill"></i>' : '<i class="bi bi-mic-mute-fill"></i>';
      btn.classList.toggle('btn-warning', !rtcState.micEnabled);
      btn.classList.toggle('btn-secondary-soft', rtcState.micEnabled);
    });
  }

  function ensureCallAudioEl(userId, stream) {
    const pool = document.getElementById('callRemoteAudioPool');
    if (!pool) return;
    let aud = document.getElementById(`callAudio-${userId}`);
    if (!aud) {
      aud = document.createElement('audio');
      aud.id = `callAudio-${userId}`;
      aud.autoplay = true;
      pool.appendChild(aud);
    }
    if (stream && aud.srcObject !== stream) {
      aud.srcObject = stream;
    }
  }

  function renderCallStage() {
    const grid = document.getElementById('callStageGrid');
    const nameEl = document.getElementById('activeCallPeerName');
    const avaEl = document.getElementById('activeCallPeerAvatar');
    const statusEl = document.getElementById('callStatusText');
    const rosterToggle = document.getElementById('callRosterToggleBtn');
    const rosterBadge = document.getElementById('callRosterCountBadge');
    if (!grid) return;

    const isMulti = rtcState.members.size > 1;
    if (nameEl) {
      nameEl.textContent = isMulti
        ? (rtcState.conversationTitle || 'Group Call')
        : (rtcState.kind === 'video' ? 'Video Call' : 'Voice Call');
    }
    if (avaEl) avaEl.src = rtcState.conversationAvatar || '/images/avatar/placeholder.jpg';

    rosterToggle?.classList.toggle('d-none', !isMulti);
    const joinedCount = Array.from(rtcState.members.values()).filter((m) => m.state === 'joined').length + (rtcState.active ? 1 : 0);
    if (rosterBadge) rosterBadge.textContent = String(joinedCount);

    if (statusEl) {
      if (joinedCount > 1) {
        statusEl.textContent = rtcState.timerHandle
          ? (isMulti ? `${formatCallDuration(rtcState.seconds)} · ${joinedCount} in call` : formatCallDuration(rtcState.seconds))
          : (isMulti ? `${joinedCount} connected` : 'Connected');
      } else {
        const anyRinging = Array.from(rtcState.members.values()).some((m) => m.state === 'ringing');
        statusEl.textContent = anyRinging ? 'Calling...' : 'Waiting for members...';
      }
    }

    const displayMembers = Array.from(rtcState.members.values()).filter((m) => m.state === 'joined' || m.state === 'ringing');
    const fallbackMembers = displayMembers.length ? displayMembers : Array.from(rtcState.members.values());

    if (!fallbackMembers.length) {
      grid.innerHTML = `<div class="col-12 d-flex flex-column align-items-center text-center text-white py-4">
        <div class="avatar avatar-xxl mb-2"><img src="${escapeHtml(rtcState.conversationAvatar || '/images/avatar/placeholder.jpg')}" alt="" class="avatar-img rounded-circle border border-3 border-success"/></div>
        <div class="fw-semibold small mt-1">${escapeHtml(rtcState.conversationTitle)}</div>
        <div class="small text-white-50 mt-1">Waiting for participants...</div>
      </div>`;
      syncLocalVideoPreview();
      return;
    }

    const colCls = fallbackMembers.length === 1
      ? 'col-12'
      : (fallbackMembers.length === 2 ? 'col-sm-6' : 'col-sm-6 col-md-4');

    const tileH = rtcState.expanded
      ? (fallbackMembers.length <= 2 ? '360px' : '240px')
      : (fallbackMembers.length === 1 ? '300px' : '200px');

    const activeIds = new Set(fallbackMembers.map((m) => m._id));
    Array.from(grid.children).forEach((child) => {
      const tid = child.dataset?.callTileId;
      if (!tid || !activeIds.has(tid)) child.remove();
    });

    fallbackMembers.forEach((m) => {
      const peerEntry = rtcState.peers.get(m._id);
      const stream = peerEntry?.stream || null;
      const vidActive = m.state === 'joined' && hasLiveVideo(stream, m.camEnabled);
      if (stream) ensureCallAudioEl(m._id, stream);

      let col = grid.querySelector(`[data-call-tile-id="${m._id}"]`);
      if (!col) {
        col = document.createElement('div');
        col.dataset.callTileId = m._id;
        col.innerHTML = `<div class="position-relative bg-secondary bg-opacity-25 rounded overflow-hidden d-flex align-items-center justify-content-center border border-secondary border-opacity-25 w-100 js-tile-box">
          <video autoplay playsinline class="w-100 h-100 object-fit-cover js-tile-video d-none"></video>
          <div class="d-flex flex-column align-items-center justify-content-center text-center text-white p-3 w-100 js-tile-avatar-card">
            <div class="avatar avatar-xl mb-2"><img src="${escapeHtml(m.avatarUrl || '/images/avatar/placeholder.jpg')}" alt="" class="avatar-img rounded-circle border border-2 border-light js-tile-avatar-img"/></div>
            <div class="fw-semibold fs-6 text-truncate mw-100 px-2 js-tile-name"></div>
            <div class="small text-white-50 js-tile-sub"></div>
          </div>
          <div class="position-absolute bottom-0 start-0 m-2 px-2 py-1 rounded bg-dark bg-opacity-75 text-white small d-flex align-items-center gap-1 js-tile-pill">
            <span class="text-truncate js-tile-pill-name" style="max-width: 160px;"></span>
            <i class="bi bi-mic-mute-fill text-warning d-none js-tile-mic-off"></i>
            <i class="bi bi-camera-video-off-fill text-white-50 d-none js-tile-cam-off"></i>
          </div>
        </div>`;
        grid.appendChild(col);
      }

      col.className = colCls;
      const box = col.querySelector('.js-tile-box');
      if (box) box.style.height = tileH;
      const vidEl = col.querySelector('.js-tile-video');
      const cardEl = col.querySelector('.js-tile-avatar-card');
      const avaImg = col.querySelector('.js-tile-avatar-img');
      const nameTxt = col.querySelector('.js-tile-name');
      const subTxt = col.querySelector('.js-tile-sub');
      const pill = col.querySelector('.js-tile-pill');
      const pillSpan = col.querySelector('.js-tile-pill-name');
      const micOff = col.querySelector('.js-tile-mic-off');
      const camOff = col.querySelector('.js-tile-cam-off');

      if (avaImg) avaImg.src = m.avatarUrl || '/images/avatar/placeholder.jpg';
      if (nameTxt) nameTxt.textContent = m.fullName || 'Member';
      if (pillSpan) {
        pillSpan.textContent = vidActive ? (m.fullName || 'Member') : '';
        pillSpan.classList.toggle('d-none', !vidActive);
      }
      if (subTxt) {
        if (m.state === 'ringing') subTxt.textContent = 'Ringing...';
        else if (m.state === 'declined') subTxt.textContent = 'Declined';
        else if (m.state === 'joined') subTxt.textContent = m.camEnabled === false ? 'Camera off' : (rtcState.kind === 'video' ? 'Connecting video...' : 'In voice call');
        else subTxt.textContent = 'Not in call';
      }
      const micIsOff = m.micEnabled === false;
      const camIsOff = m.camEnabled === false && rtcState.kind === 'video';
      if (micOff) micOff.classList.toggle('d-none', !micIsOff);
      if (camOff) camOff.classList.toggle('d-none', !camIsOff);
      if (pill) {
        const showPill = vidActive || micIsOff || camIsOff;
        pill.classList.toggle('d-none', !showPill);
        pill.classList.toggle('d-flex', showPill);
      }

      if (vidEl) {
        if (stream && vidEl.srcObject !== stream) vidEl.srcObject = stream;
        vidEl.classList.toggle('d-none', !vidActive);
      }
      if (cardEl) {
        cardEl.classList.toggle('d-none', vidActive);
        cardEl.classList.toggle('d-flex', !vidActive);
      }
    });

    syncLocalVideoPreview();
    if (isMulti) renderCallRoster();
  }

  function renderCallRoster() {
    const ul = document.getElementById('callParticipantsRoster');
    if (!ul) return;
    const rows = Array.from(rtcState.members.values());
    if (!rows.length) {
      ul.innerHTML = '<li class="list-group-item small text-secondary">No other members in this chat.</li>';
      return;
    }
    ul.innerHTML = rows.map((m) => {
      let badgeCls = 'bg-secondary bg-opacity-10 text-secondary';
      let badgeTxt = 'Idle';
      if (m.state === 'joined') { badgeCls = 'bg-success bg-opacity-10 text-success'; badgeTxt = 'In call'; }
      else if (m.state === 'ringing') { badgeCls = 'bg-warning bg-opacity-10 text-warning'; badgeTxt = 'Ringing...'; }
      else if (m.state === 'declined') { badgeCls = 'bg-danger bg-opacity-10 text-danger'; badgeTxt = 'Declined'; }

      const ringBtn = m.state === 'joined'
        ? ''
        : `<button type="button" class="btn btn-xs btn-primary-soft js-webrtc-ring-member" data-user-id="${escapeHtml(m._id)}" title="Ring ${escapeHtml(m.fullName)}"><i class="bi bi-bell-fill me-1"></i>Ring</button>`;

      return `<li class="list-group-item d-flex align-items-center justify-content-between gap-2 py-2 px-3">
        <div class="d-flex align-items-center gap-2 overflow-hidden">
          <div class="avatar avatar-xs flex-shrink-0"><img src="${escapeHtml(m.avatarUrl || '/images/avatar/placeholder.jpg')}" alt="" class="avatar-img rounded-circle"/></div>
          <div class="overflow-hidden">
            <div class="fs-6 fw-semibold text-truncate">${escapeHtml(m.fullName)}</div>
            <span class="badge ${badgeCls} smaller">${badgeTxt}</span>
          </div>
        </div>
        ${ringBtn}
      </li>`;
    }).join('');
  }

  function toggleCallExpand() {
    rtcState.expanded = !rtcState.expanded;
    const dlg = document.getElementById('modalActiveCallDialog');
    const stage = document.getElementById('callStageContainer');
    dlg?.classList.toggle('modal-fullscreen', rtcState.expanded);
    if (stage) stage.style.minHeight = rtcState.expanded ? '72vh' : '340px';
    document.querySelectorAll('.js-webrtc-toggle-expand').forEach((btn) => {
      btn.innerHTML = rtcState.expanded ? '<i class="bi bi-fullscreen-exit"></i>' : '<i class="bi bi-arrows-fullscreen"></i>';
    });
    renderCallStage();
  }

  function toggleCallRoster() {
    rtcState.rosterOpen = !rtcState.rosterOpen;
    const stageCol = document.getElementById('callStageCol');
    const rosterCol = document.getElementById('callRosterCol');
    if (rosterCol) rosterCol.classList.toggle('d-none', !rtcState.rosterOpen);
    if (stageCol) {
      stageCol.className = rtcState.rosterOpen ? 'col-lg-8' : 'col-12';
    }
    renderCallRoster();
  }

  function createPeerConnection(peerUserId, callId) {
    if (rtcState.peers.has(peerUserId)) {
      try { rtcState.peers.get(peerUserId).pc.close(); } catch { }
      rtcState.peers.delete(peerUserId);
    }
    const pc = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      ],
    });
    const remoteStream = new MediaStream();
    const entry = { pc, stream: remoteStream, pendingCandidates: [] };
    rtcState.peers.set(peerUserId, entry);

    if (rtcState.localStream) {
      rtcState.localStream.getTracks().forEach((track) => {
        try { pc.addTrack(track, rtcState.localStream); } catch { }
      });
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendCallSignal(
          { targetUserId: peerUserId, conversationId: rtcState.conversationId || undefined },
          'webrtc:ice',
          { callId, candidate: ev.candidate }
        );
      }
    };

    pc.ontrack = (ev) => {
      const s = ev.streams?.[0];
      if (s) {
        entry.stream = s;
      } else if (ev.track) {
        entry.stream.addTrack(ev.track);
      }
      if (ev.track) {
        ev.track.onmute = () => renderCallStage();
        ev.track.onunmute = () => renderCallStage();
        ev.track.onended = () => renderCallStage();
      }
      const member = rtcState.members.get(peerUserId);
      if (member) member.state = 'joined';
      renderCallStage();
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      const member = rtcState.members.get(peerUserId);
      if (st === 'connected') {
        if (member) member.state = 'joined';
        if (!rtcState.timerHandle) {
          rtcState.seconds = 0;
          rtcState.timerHandle = setInterval(() => {
            rtcState.seconds += 1;
            renderCallStage();
          }, 1000);
        }
        renderCallStage();
      } else if (st === 'disconnected' || st === 'failed' || st === 'closed') {
        if (rtcState.peers.get(peerUserId)?.pc === pc) {
          rtcState.peers.delete(peerUserId);
          document.getElementById(`callAudio-${peerUserId}`)?.remove();
          if (member && member.state === 'joined') member.state = 'idle';
          renderCallStage();
          if (!rtcState.conversationId && rtcState.peers.size === 0 && rtcState.active) {
            endActiveCall(false);
          }
        }
      }
    };

    return entry;
  }

  async function acquireCallMedia(kind) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone/camera access is not supported in this browser.');
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: kind === 'video',
      });
      rtcState.localStream = stream;
      rtcState.micEnabled = true;
      rtcState.camEnabled = kind === 'video' && stream.getVideoTracks().length > 0;
      startLocalAudioLevelMeter(stream);
      syncLocalVideoPreview();
      return stream;
    } catch (err) {
      if (kind === 'video') {
        // Fallback gracefully to audio-only when camera is busy or denied, so profile avatar shows!
        const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        rtcState.localStream = audioStream;
        rtcState.micEnabled = true;
        rtcState.camEnabled = false;
        startLocalAudioLevelMeter(audioStream);
        syncLocalVideoPreview();
        showToast('Camera unavailable; joined with profile avatar.', 'info');
        return audioStream;
      }
      throw err;
    }
  }

  async function sendOfferToPeer(peerUserId) {
    const entry = createPeerConnection(peerUserId, rtcState.callId);
    const offer = await entry.pc.createOffer();
    await entry.pc.setLocalDescription(offer);
    await sendCallSignal(
      { targetUserId: peerUserId, conversationId: rtcState.conversationId || undefined },
      'webrtc:offer',
      {
        callId: rtcState.callId,
        conversationId: rtcState.conversationId || undefined,
        title: rtcState.conversationTitle,
        kind: rtcState.kind,
        sdp: offer,
        micEnabled: rtcState.micEnabled,
        camEnabled: rtcState.camEnabled,
      }
    );
  }

  function applyRemoteCallState(cs) {
    if (!cs) return;
    window.dispatchEvent(new CustomEvent('social:call:state', { detail: cs }));
    if (!rtcState.active || (rtcState.conversationId && cs.conversationId !== rtcState.conversationId)) return;
    const joinedSet = new Set((cs.joinedIds || []).map(String));
    const ringingSet = new Set((cs.ringingIds || []).map(String));
    const declinedSet = new Set((cs.declinedIds || []).map(String));
    rtcState.members.forEach((m, uid) => {
      if (joinedSet.has(uid)) m.state = 'joined';
      else if (ringingSet.has(uid)) m.state = 'ringing';
      else if (declinedSet.has(uid)) m.state = 'declined';
      else m.state = 'idle';
    });
    renderCallStage();
  }

  async function startConversationCall({ conversationId = '', conversationTitle = 'Call', conversationAvatar = '/images/avatar/placeholder.jpg', participants = [], kind = 'audio' }) {
    if (!currentUserId) return;
    if (rtcState.active) {
      showToast('You already have an active call.', 'warning');
      return;
    }
    const others = (participants || []).filter((p) => String(p._id) !== String(currentUserId));
    if (!others.length) {
      showToast('No other members in this conversation to call.', 'warning');
      return;
    }

    try {
      const callId = `call_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      rtcState.active = true;
      rtcState.isHost = true;
      rtcState.conversationId = conversationId ? String(conversationId) : '';
      rtcState.conversationTitle = conversationTitle || (others.length === 1 ? others[0].fullName : 'Group Call');
      rtcState.conversationAvatar = conversationAvatar || others[0]?.avatarUrl || '/images/avatar/placeholder.jpg';
      rtcState.callId = callId;
      rtcState.kind = kind === 'video' ? 'video' : 'audio';
      rtcState.expanded = false;
      rtcState.rosterOpen = others.length > 1;
      rtcState.members = new Map();
      others.forEach((p) => {
        rtcState.members.set(String(p._id), {
          _id: String(p._id),
          fullName: p.fullName || p.username || 'Member',
          avatarUrl: p.avatarUrl || '/images/avatar/placeholder.jpg',
          state: 'ringing',
          micEnabled: true,
          camEnabled: rtcState.kind === 'video',
        });
      });

      const stageCol = document.getElementById('callStageCol');
      const rosterCol = document.getElementById('callRosterCol');
      const dlg = document.getElementById('modalActiveCallDialog');
      dlg?.classList.remove('modal-fullscreen');
      if (rosterCol) rosterCol.classList.toggle('d-none', !rtcState.rosterOpen);
      if (stageCol) stageCol.className = rtcState.rosterOpen ? 'col-lg-8' : 'col-12';

      renderCallStage();
      const modalEl = document.getElementById('modalActiveCall');
      if (modalEl) bootstrap.Modal.getOrCreateInstance(modalEl).show();

      await acquireCallMedia(rtcState.kind);
      startFastCallPoller();

      const memberSummaries = participants.map((p) => ({
        _id: String(p._id),
        fullName: p.fullName || p.username || 'Member',
        avatarUrl: p.avatarUrl || '/images/avatar/placeholder.jpg',
      }));

      if (rtcState.conversationId) {
        const res = await sendCallSignal(
          { conversationId: rtcState.conversationId },
          'webrtc:invite',
          {
            callId,
            title: rtcState.conversationTitle,
            kind: rtcState.kind,
            participants: memberSummaries,
          }
        );
        if (res?.callState) applyRemoteCallState(res.callState);
      } else {
        await sendOfferToPeer(others[0]._id);
      }
      renderCallStage();
    } catch (err) {
      endActiveCall(false);
      showToast(err.message || 'Unable to start call.', 'danger');
    }
  }

  async function startWebRtcCall({ targetUserId, targetName, targetAvatar, kind = 'audio' }) {
    return startConversationCall({
      conversationId: '',
      conversationTitle: targetName || 'User',
      conversationAvatar: targetAvatar || '/images/avatar/placeholder.jpg',
      participants: [{ _id: targetUserId, fullName: targetName || 'User', avatarUrl: targetAvatar || '/images/avatar/placeholder.jpg' }],
      kind,
    });
  }

  async function joinConversationCall({ conversationId, conversationTitle = 'Call', conversationAvatar = '/images/avatar/placeholder.jpg', participants = [], callState = null }) {
    if (!currentUserId || !conversationId) return;
    if (rtcState.active) {
      showToast('You already have an active call.', 'warning');
      return;
    }
    try {
      const others = (participants || []).filter((p) => String(p._id) !== String(currentUserId));
      const joinedSet = new Set((callState?.joinedIds || []).map(String));
      const ringingSet = new Set((callState?.ringingIds || []).map(String));
      const declinedSet = new Set((callState?.declinedIds || []).map(String));

      rtcState.active = true;
      rtcState.isHost = Boolean(callState?.hostId && String(callState.hostId) === String(currentUserId));
      rtcState.conversationId = String(conversationId);
      rtcState.conversationTitle = conversationTitle || callState?.title || 'Group Call';
      rtcState.conversationAvatar = conversationAvatar || others[0]?.avatarUrl || '/images/avatar/placeholder.jpg';
      rtcState.callId = callState?.callId || `call_${Date.now()}`;
      rtcState.kind = callState?.kind === 'video' ? 'video' : 'audio';
      rtcState.expanded = false;
      rtcState.rosterOpen = others.length > 1;
      rtcState.members = new Map();
      others.forEach((p) => {
        const uid = String(p._id);
        let st = 'idle';
        if (joinedSet.has(uid)) st = 'joined';
        else if (ringingSet.has(uid)) st = 'ringing';
        else if (declinedSet.has(uid)) st = 'declined';
        rtcState.members.set(uid, {
          _id: uid,
          fullName: p.fullName || p.username || 'Member',
          avatarUrl: p.avatarUrl || '/images/avatar/placeholder.jpg',
          state: st,
          micEnabled: true,
          camEnabled: rtcState.kind === 'video',
        });
      });

      const stageCol = document.getElementById('callStageCol');
      const rosterCol = document.getElementById('callRosterCol');
      if (rosterCol) rosterCol.classList.toggle('d-none', !rtcState.rosterOpen);
      if (stageCol) stageCol.className = rtcState.rosterOpen ? 'col-lg-8' : 'col-12';

      renderCallStage();
      const modalEl = document.getElementById('modalActiveCall');
      if (modalEl) bootstrap.Modal.getOrCreateInstance(modalEl).show();

      await acquireCallMedia(rtcState.kind);
      startFastCallPoller();

      const res = await sendCallSignal(
        { conversationId: rtcState.conversationId },
        'webrtc:join',
        { callId: rtcState.callId, kind: rtcState.kind, micEnabled: rtcState.micEnabled, camEnabled: rtcState.camEnabled }
      );
      if (res?.callState) applyRemoteCallState(res.callState);
    } catch (err) {
      endActiveCall(false);
      showToast(err.message || 'Could not join call.', 'danger');
    }
  }

  async function acceptIncomingCall() {
    const req = rtcState.pendingIncoming;
    if (!req) return;
    stopRingtonePulse();
    bootstrap.Modal.getInstance(document.getElementById('modalIncomingCall'))?.hide();
    rtcState.pendingIncoming = null;

    if (req.conversationId) {
      await joinConversationCall({
        conversationId: req.conversationId,
        conversationTitle: req.title || req.fromName || 'Call',
        conversationAvatar: req.fromAvatar || '/images/avatar/placeholder.jpg',
        participants: Array.isArray(req.participants) && req.participants.length
          ? req.participants
          : [{ _id: req.fromUserId, fullName: req.fromName, avatarUrl: req.fromAvatar }],
        callState: req.callState || { callId: req.callId, kind: req.kind, joinedIds: [req.fromUserId] },
      });
      return;
    }

    // Direct 1-on-1 offer fallback
    try {
      const peerId = String(req.fromUserId);
      rtcState.active = true;
      rtcState.isHost = false;
      rtcState.conversationId = '';
      rtcState.conversationTitle = req.fromName || 'User';
      rtcState.conversationAvatar = req.fromAvatar || '/images/avatar/placeholder.jpg';
      rtcState.callId = req.callId || '';
      rtcState.kind = req.kind === 'video' ? 'video' : 'audio';
      rtcState.rosterOpen = false;
      rtcState.members = new Map([[peerId, {
        _id: peerId,
        fullName: req.fromName || 'User',
        avatarUrl: req.fromAvatar || '/images/avatar/placeholder.jpg',
        state: 'joined',
        micEnabled: true,
        camEnabled: req.kind === 'video',
      }]]);

      renderCallStage();
      const activeModal = document.getElementById('modalActiveCall');
      if (activeModal) bootstrap.Modal.getOrCreateInstance(activeModal).show();

      await acquireCallMedia(rtcState.kind);
      const entry = createPeerConnection(peerId, rtcState.callId);

      if (req.sdp) {
        await entry.pc.setRemoteDescription(new RTCSessionDescription(req.sdp));
        const buffered = rtcState.pendingIceBeforeAccept.get(peerId) || [];
        for (const c of buffered) {
          try { await entry.pc.addIceCandidate(new RTCIceCandidate(c)); } catch { }
        }
        rtcState.pendingIceBeforeAccept.delete(peerId);
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        await sendCallSignal(peerId, 'webrtc:answer', {
          callId: rtcState.callId,
          sdp: answer,
          micEnabled: rtcState.micEnabled,
          camEnabled: rtcState.camEnabled,
        });
      }
      startFastCallPoller();
      renderCallStage();
    } catch (err) {
      endActiveCall(true);
      showToast(err.message || 'Could not answer call.', 'danger');
    }
  }

  function declineIncomingCall() {
    const req = rtcState.pendingIncoming;
    rtcState.pendingIncoming = null;
    rtcState.pendingIceBeforeAccept.clear();
    stopRingtonePulse();
    bootstrap.Modal.getInstance(document.getElementById('modalIncomingCall'))?.hide();
    if (req) {
      sendCallSignal(
        req.conversationId ? { conversationId: req.conversationId } : { targetUserId: req.fromUserId },
        'webrtc:reject',
        { callId: req.callId }
      );
    }
  }

  async function ringCallParticipants(singleUserId) {
    if (!rtcState.active || !rtcState.conversationId) {
      return showToast('Ringing is available inside active conversation calls.', 'info');
    }
    const targetUserIds = singleUserId
      ? [String(singleUserId)]
      : Array.from(rtcState.members.values()).filter((m) => m.state !== 'joined').map((m) => m._id);

    if (!targetUserIds.length) {
      return showToast('All members are already in the call.', 'info');
    }

    const memberSummaries = [
      { _id: String(currentUserId), fullName: 'Host', avatarUrl: document.getElementById('localCallAvatar')?.src || '/images/avatar/placeholder.jpg' },
      ...Array.from(rtcState.members.values()).map((m) => ({ _id: m._id, fullName: m.fullName, avatarUrl: m.avatarUrl })),
    ];

    targetUserIds.forEach((uid) => {
      const m = rtcState.members.get(uid);
      if (m) m.state = 'ringing';
    });
    renderCallStage();

    await sendCallSignal(
      { conversationId: rtcState.conversationId, targetUserIds },
      'webrtc:ring',
      { callId: rtcState.callId, title: rtcState.conversationTitle, kind: rtcState.kind, participants: memberSummaries }
    );
    showToast(singleUserId ? 'Ringing member...' : `Ringing ${targetUserIds.length} member(s)...`, 'info');
  }

  function endActiveCall(notifyPeers = true) {
    stopRingtonePulse();
    stopFastCallPoller();
    if (notifyPeers && rtcState.active) {
      if (rtcState.conversationId) {
        const endEvent = (rtcState.isHost || rtcState.members.size <= 1) ? 'webrtc:end' : 'webrtc:leave';
        sendCallSignal(
          { conversationId: rtcState.conversationId },
          endEvent,
          { callId: rtcState.callId }
        );
      } else {
        const firstPeer = Array.from(rtcState.members.keys())[0];
        if (firstPeer) sendCallSignal(firstPeer, 'webrtc:end', { callId: rtcState.callId });
      }
    }
    if (rtcState.timerHandle) {
      clearInterval(rtcState.timerHandle);
      rtcState.timerHandle = null;
    }
    rtcState.peers.forEach((entry) => {
      try { entry.pc.close(); } catch { }
    });
    rtcState.peers.clear();
    if (rtcState.localStream) {
      rtcState.localStream.getTracks().forEach((t) => {
        try { t.stop(); } catch { }
      });
      rtcState.localStream = null;
    }
    if (rtcState.audioMeterTimer) {
      clearInterval(rtcState.audioMeterTimer);
      rtcState.audioMeterTimer = null;
    }
    if (rtcState.audioCtx) {
      try { rtcState.audioCtx.close(); } catch { }
      rtcState.audioCtx = null;
    }
    rtcState.monitorSelf = false;
    const monEl = document.getElementById('localCallMonitorAudio');
    if (monEl) {
      monEl.muted = true;
      monEl.srcObject = null;
    }
    rtcState.active = false;
    rtcState.isHost = false;
    rtcState.conversationId = '';
    rtcState.callId = '';
    rtcState.expanded = false;
    rtcState.rosterOpen = false;
    rtcState.members.clear();
    rtcState.pendingIncoming = null;
    rtcState.pendingIceBeforeAccept.clear();

    window.dispatchEvent(new CustomEvent('social:call:state', { detail: null }));
    const pool = document.getElementById('callRemoteAudioPool');
    if (pool) pool.innerHTML = '';
    const localVid = document.getElementById('localCallVideo');
    if (localVid) localVid.srcObject = null;
    document.getElementById('modalActiveCallDialog')?.classList.remove('modal-fullscreen');
    const stage = document.getElementById('callStageContainer');
    if (stage) stage.style.minHeight = '320px';
    bootstrap.Modal.getInstance(document.getElementById('modalActiveCall'))?.hide();
    bootstrap.Modal.getInstance(document.getElementById('modalIncomingCall'))?.hide();
  }

  function toggleWebRtcMonitor() {
    if (!rtcState.localStream) return;
    rtcState.monitorSelf = !rtcState.monitorSelf;
    syncLocalMonitorAudio();
    showToast(rtcState.monitorSelf ? 'Mic self-monitor enabled (use headphones to avoid echo).' : 'Mic self-monitor turned off.', 'info');
  }

  function toggleWebRtcMic() {
    if (!rtcState.localStream) return;
    rtcState.micEnabled = !rtcState.micEnabled;
    rtcState.localStream.getAudioTracks().forEach((t) => { t.enabled = rtcState.micEnabled; });
    syncLocalVideoPreview();
    if (rtcState.conversationId) {
      sendCallSignal({ conversationId: rtcState.conversationId }, 'webrtc:media-state', {
        callId: rtcState.callId,
        micEnabled: rtcState.micEnabled,
        camEnabled: rtcState.camEnabled,
      });
    } else {
      rtcState.peers.forEach((_, pid) => {
        sendCallSignal(pid, 'webrtc:media-state', { callId: rtcState.callId, micEnabled: rtcState.micEnabled, camEnabled: rtcState.camEnabled });
      });
    }
  }

  async function toggleWebRtcCam() {
    if (!rtcState.localStream) return;
    const vTracks = rtcState.localStream.getVideoTracks();
    if (!vTracks.length && !rtcState.camEnabled) {
      try {
        const camStream = await navigator.mediaDevices.getUserMedia({ video: true });
        const newTrack = camStream.getVideoTracks()[0];
        if (newTrack) {
          rtcState.localStream.addTrack(newTrack);
          rtcState.kind = 'video';
          for (const [pid, entry] of rtcState.peers.entries()) {
            try {
              entry.pc.addTrack(newTrack, rtcState.localStream);
              await sendOfferToPeer(pid);
            } catch { }
          }
          rtcState.camEnabled = true;
        }
      } catch {
        showToast('Camera could not be enabled.', 'warning');
        return;
      }
    } else {
      rtcState.camEnabled = !rtcState.camEnabled;
      vTracks.forEach((t) => { t.enabled = rtcState.camEnabled; });
    }
    syncLocalVideoPreview();
    if (rtcState.conversationId) {
      sendCallSignal({ conversationId: rtcState.conversationId }, 'webrtc:media-state', {
        callId: rtcState.callId,
        micEnabled: rtcState.micEnabled,
        camEnabled: rtcState.camEnabled,
      });
    } else {
      rtcState.peers.forEach((_, pid) => {
        sendCallSignal(pid, 'webrtc:media-state', { callId: rtcState.callId, micEnabled: rtcState.micEnabled, camEnabled: rtcState.camEnabled });
      });
    }
  }

  async function handleIncomingCallSignal(eventType, rawData) {
    if (!rawData) return;
    const data = rawData.payload && typeof rawData.payload === 'object' ? { ...rawData, ...rawData.payload } : rawData;
    const fromId = String(data.fromUserId || '');
    if (fromId === String(currentUserId)) return;

    if (data.callState) {
      applyRemoteCallState(data.callState);
    }

    if (eventType === 'webrtc:invite' || eventType === 'webrtc:ring') {
      if (rtcState.active || rtcState.pendingIncoming) {
        if (!rtcState.active) {
          sendCallSignal(data.conversationId ? { conversationId: data.conversationId } : fromId, 'webrtc:reject', { callId: data.callId, reason: 'busy' });
        }
        return;
      }
      rtcState.pendingIncoming = data;
      document.getElementById('incomingCallAvatar').src = data.fromAvatar || '/images/avatar/placeholder.jpg';
      const callerLabel = data.fromName || 'Incoming Call';
      document.getElementById('incomingCallName').textContent = callerLabel;
      const convLabel = document.getElementById('incomingCallConvLabel');
      if (convLabel) {
        convLabel.textContent = (data.title && data.title !== callerLabel) ? data.title : '';
      }
      document.getElementById('incomingCallTypeLabel').textContent = data.kind === 'video' ? 'Incoming video call...' : 'Incoming voice call...';
      const m = document.getElementById('modalIncomingCall');
      if (m) bootstrap.Modal.getOrCreateInstance(m).show();
      startRingtonePulse();
      startFastCallPoller();
    } else if (eventType === 'webrtc:join') {
      if (!rtcState.active || (rtcState.conversationId && data.conversationId !== rtcState.conversationId)) return;
      if (!rtcState.members.has(fromId)) {
        rtcState.members.set(fromId, {
          _id: fromId,
          fullName: data.fromName || 'Member',
          avatarUrl: data.fromAvatar || '/images/avatar/placeholder.jpg',
          state: 'joined',
          micEnabled: data.micEnabled !== false,
          camEnabled: Boolean(data.camEnabled),
        });
      } else {
        const m = rtcState.members.get(fromId);
        m.state = 'joined';
        if (typeof data.micEnabled === 'boolean') m.micEnabled = data.micEnabled;
        if (typeof data.camEnabled === 'boolean') m.camEnabled = data.camEnabled;
      }
      renderCallStage();
      // Deterministic offer tie-breaker or joining-user initiates? Existing joined users initiate offer OR lexicographical check?
      // Actually when existing peer receives 'webrtc:join', let existing peer send offer directly!
      await sendOfferToPeer(fromId);
    } else if (eventType === 'webrtc:offer') {
      if (data.conversationId && rtcState.active && rtcState.conversationId === data.conversationId) {
        const member = rtcState.members.get(fromId) || {
          _id: fromId,
          fullName: data.fromName || 'Member',
          avatarUrl: data.fromAvatar || '/images/avatar/placeholder.jpg',
          state: 'joined',
          micEnabled: data.micEnabled !== false,
          camEnabled: Boolean(data.camEnabled),
        };
        member.state = 'joined';
        if (typeof data.micEnabled === 'boolean') member.micEnabled = data.micEnabled;
        if (typeof data.camEnabled === 'boolean') member.camEnabled = data.camEnabled;
        rtcState.members.set(fromId, member);

        const entry = createPeerConnection(fromId, rtcState.callId);
        await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
        for (const c of entry.pendingCandidates) {
          try { await entry.pc.addIceCandidate(new RTCIceCandidate(c)); } catch { }
        }
        entry.pendingCandidates = [];
        const answer = await entry.pc.createAnswer();
        await entry.pc.setLocalDescription(answer);
        await sendCallSignal(
          { targetUserId: fromId, conversationId: rtcState.conversationId },
          'webrtc:answer',
          { callId: rtcState.callId, sdp: answer, micEnabled: rtcState.micEnabled, camEnabled: rtcState.camEnabled }
        );
        renderCallStage();
        return;
      }

      // 1-on-1 incoming direct offer
      if (rtcState.active || rtcState.pendingIncoming) {
        sendCallSignal(fromId, 'webrtc:reject', { callId: data.callId, reason: 'busy' });
        return;
      }
      rtcState.pendingIncoming = data;
      rtcState.pendingIceBeforeAccept.clear();
      document.getElementById('incomingCallAvatar').src = data.fromAvatar || '/images/avatar/placeholder.jpg';
      document.getElementById('incomingCallName').textContent = data.fromName || 'Incoming Call';
      const convLabel = document.getElementById('incomingCallConvLabel');
      if (convLabel) convLabel.textContent = '';
      document.getElementById('incomingCallTypeLabel').textContent = data.kind === 'video' ? 'Incoming video call...' : 'Incoming voice call...';
      const m = document.getElementById('modalIncomingCall');
      if (m) bootstrap.Modal.getOrCreateInstance(m).show();
      startRingtonePulse();
      startFastCallPoller();
    } else if (eventType === 'webrtc:answer') {
      const entry = rtcState.peers.get(fromId);
      if (entry && data.sdp) {
        try {
          await entry.pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
          for (const c of entry.pendingCandidates) {
            try { await entry.pc.addIceCandidate(new RTCIceCandidate(c)); } catch { }
          }
          entry.pendingCandidates = [];
          const member = rtcState.members.get(fromId);
          if (member) {
            member.state = 'joined';
            if (typeof data.micEnabled === 'boolean') member.micEnabled = data.micEnabled;
            if (typeof data.camEnabled === 'boolean') member.camEnabled = data.camEnabled;
          }
          renderCallStage();
        } catch { }
      }
    } else if (eventType === 'webrtc:ice') {
      if (data.candidate) {
        const entry = rtcState.peers.get(fromId);
        if (entry && entry.pc.remoteDescription) {
          try { await entry.pc.addIceCandidate(new RTCIceCandidate(data.candidate)); } catch { }
        } else if (entry) {
          entry.pendingCandidates.push(data.candidate);
        } else {
          if (!rtcState.pendingIceBeforeAccept.has(fromId)) rtcState.pendingIceBeforeAccept.set(fromId, []);
          rtcState.pendingIceBeforeAccept.get(fromId).push(data.candidate);
        }
      }
    } else if (eventType === 'webrtc:media-state') {
      const member = rtcState.members.get(fromId);
      if (member) {
        if (typeof data.micEnabled === 'boolean') member.micEnabled = data.micEnabled;
        if (typeof data.camEnabled === 'boolean') member.camEnabled = data.camEnabled;
        renderCallStage();
      }
    } else if (eventType === 'webrtc:reject') {
      const member = rtcState.members.get(fromId);
      if (member) member.state = 'declined';
      if (!rtcState.conversationId) {
        showToast('Call declined or user is busy.', 'info');
        endActiveCall(false);
      } else {
        showToast(`${data.fromName || 'Member'} declined.`, 'info');
        renderCallStage();
      }
    } else if (eventType === 'webrtc:leave' || eventType === 'webrtc:end') {
      const entry = rtcState.peers.get(fromId);
      if (entry) {
        try { entry.pc.close(); } catch { }
        rtcState.peers.delete(fromId);
      }
      document.getElementById(`callAudio-${fromId}`)?.remove();
      const member = rtcState.members.get(fromId);
      if (member) member.state = 'idle';

      const isCallTerminated = eventType === 'webrtc:end' || !rtcState.conversationId || (data.callState === null);
      if (rtcState.pendingIncoming && (isCallTerminated || String(rtcState.pendingIncoming.fromUserId) === fromId)) {
        stopRingtonePulse();
        rtcState.pendingIncoming = null;
        bootstrap.Modal.getInstance(document.getElementById('modalIncomingCall'))?.hide();
        if (!rtcState.active) stopFastCallPoller();
      }
      if (isCallTerminated) {
        window.dispatchEvent(new CustomEvent('social:call:state', { detail: null }));
        if (rtcState.active) {
          showToast('Call ended.', 'info');
          endActiveCall(false);
        }
      } else if (rtcState.active) {
        renderCallStage();
      }
    }
  }

  let pollInFlight = false;
  async function pollCallSignalsOnce() {
    if (!currentUserId || pollInFlight) return;
    pollInFlight = true;
    try {
      const res = await apiFetch('/api/calls/poll');
      for (const sig of res.signals || []) {
        await handleIncomingCallSignal(sig.eventType, sig);
      }
    } catch { }
    pollInFlight = false;
  }

  function initRealtime() {
    if (!currentUserId) return;
    const cfg = window.__PUSHER_CONFIG__ || {};
    if (cfg.enabled && typeof Pusher !== 'undefined') {
      pusherInstance = new Pusher(cfg.key, {
        cluster: cfg.cluster,
        channelAuthorization: {
          endpoint: '/pusher/auth',
          headers: { 'x-csrf-token': csrfToken },
        },
      });

      const userCh = pusherInstance.subscribe(`private-user-${currentUserId}`);
      userCh.bind('notification:new', handleIncomingNotif);
      userCh.bind('notification:coalesced', handleIncomingNotif);
      userCh.bind('webrtc:invite', (d) => handleIncomingCallSignal('webrtc:invite', d));
      userCh.bind('webrtc:ring', (d) => handleIncomingCallSignal('webrtc:ring', d));
      userCh.bind('webrtc:join', (d) => handleIncomingCallSignal('webrtc:join', d));
      userCh.bind('webrtc:offer', (d) => handleIncomingCallSignal('webrtc:offer', d));
      userCh.bind('webrtc:answer', (d) => handleIncomingCallSignal('webrtc:answer', d));
      userCh.bind('webrtc:ice', (d) => handleIncomingCallSignal('webrtc:ice', d));
      userCh.bind('webrtc:media-state', (d) => handleIncomingCallSignal('webrtc:media-state', d));
      userCh.bind('webrtc:reject', (d) => handleIncomingCallSignal('webrtc:reject', d));
      userCh.bind('webrtc:leave', (d) => handleIncomingCallSignal('webrtc:leave', d));
      userCh.bind('webrtc:end', (d) => handleIncomingCallSignal('webrtc:end', d));
      userCh.bind('account:force-logout', () => {
        showToast('Your session was ended by an administrator.', 'danger');
        setTimeout(() => (window.location.href = '/sign-in'), 1200);
      });
      userCh.bind('system:broadcast', (d) => showToast(d.message, d.level || 'info'));

      const presence = pusherInstance.subscribe('presence-network');
      presence.bind('pusher:subscription_succeeded', (members) => {
        members.each((m) => updatePresenceDot(m.id, true));
      });
      presence.bind('pusher:member_added', (m) => updatePresenceDot(m.id, true));
      presence.bind('pusher:member_removed', (m) => updatePresenceDot(m.id, false));
      presence.bind('system:broadcast', (d) => showToast(d.message, d.level || 'info'));

      if (window.__CAN_VIEW_ADMIN__) {
        const adminCh = pusherInstance.subscribe('private-admin-ops');
        adminCh.bind('report:new', (d) => {
          updateAdminOpenReportsBadges(d.openReportsCount);
          const urg = d.autoFlagged ? ' [Urgent]' : '';
          showToast(`New ${d.targetType || 'content'} report${urg}: ${d.reason || 'Review required'}`, d.autoFlagged ? 'danger' : 'warning');
          window.dispatchEvent(new CustomEvent('social:admin:report', { detail: d }));
        });
        adminCh.bind('report:resolved', (d) => {
          updateAdminOpenReportsBadges(d.openReportsCount);
          window.dispatchEvent(new CustomEvent('social:admin:report:resolved', { detail: d }));
        });
      }
    } else {
      // Fallback notification + WebRTC call signal polling
      setInterval(() => {
        apiFetch('/api/notifications/unread-summary').then((d) => {
          const badge = document.getElementById('navNotifCountBadge');
          const blink = document.getElementById('navNotifBlink');
          if (badge) badge.textContent = `${d.unreadCount} new`;
          if (blink) blink.classList.toggle('d-none', d.unreadCount === 0);
        }).catch(() => { });
      }, 30000);
      setInterval(pollCallSignalsOnce, 2500);
    }
  }

  function updateAdminOpenReportsBadges(count) {
    if (typeof count !== 'number') return;
    document.querySelectorAll('.js-admin-open-reports-badge').forEach((el) => {
      el.textContent = String(count);
    });
  }

  function updatePresenceDot(userId, online) {
    document.querySelectorAll(`.js-presence-dot[data-user-id="${userId}"]`).forEach((el) => {
      el.classList.toggle('status-online', online);
      el.classList.toggle('status-offline', !online);
    });
  }

  function handleIncomingNotif(payload) {
    const badge = document.getElementById('navNotifCountBadge');
    const blink = document.getElementById('navNotifBlink');
    if (badge && typeof payload.unreadCount === 'number') badge.textContent = `${payload.unreadCount} new`;
    if (blink) blink.classList.remove('d-none');

    const navList = document.getElementById('navNotifList');
    if (navList && payload.message) {
      const emptyPlaceholder = navList.querySelector('li.text-center');
      if (emptyPlaceholder) emptyPlaceholder.remove();
      const li = document.createElement('li');
      li.innerHTML = `<div class="list-group-item list-group-item-action rounded badge-unread d-flex border-0 mb-1 p-3"><div class="avatar text-center d-none d-sm-inline-block"><img alt="" class="avatar-img rounded-circle" src="${escapeHtml(payload.actor?.avatarUrl || '/images/avatar/01.jpg')}"/></div><div class="ms-sm-3 flex-grow-1"><div class="d-flex justify-content-between"><p class="small mb-1">${escapeHtml(payload.message)}</p><p class="small ms-3 text-nowrap">Just now</p></div><a class="small stretched-link" href="${escapeHtml(payload.actionUrl || '/notifications')}">View</a></div></div>`;
      navList.prepend(li);
    }
    showToast(payload.message, payload.type === 'admin_alert' ? 'warning' : 'primary');
  }

  function renderEventCardHtml(ev, idPrefix = 'ev') {
    const cardCheckId = `${escapeHtml(idPrefix)}_${escapeHtml(ev._id)}`;
    const isInterested = ev.viewerRsvpStatus === 'interested';
    const isGoing = ev.viewerRsvpStatus === 'going';
    const i18n = window.__I18N__ || {};
    const badge = (ev.venueBadge || ev.isOnline)
      ? `<div class="badge bg-danger text-white mt-2 me-2 position-absolute top-0 end-0">${escapeHtml(ev.venueBadge || i18n.onlineTab || 'Online')}</div>`
      : '';
    const avatars = (ev.attendeeAvatars || [])
      .map((a) => `<li class="avatar avatar-xs"><img alt="${escapeHtml(a.fullName || '')}" class="avatar-img rounded-circle" src="${escapeHtml(a.avatarUrl || '/images/avatar/01.jpg')}"/></li>`)
      .join('');
    const extra = (ev.extraAttendeesCount || 0) > 0
      ? `<li class="avatar avatar-xs"><div class="avatar-img rounded-circle bg-primary"><span class="smaller text-white position-absolute top-50 start-50 translate-middle">+${ev.extraAttendeesCount}</span></div></li>`
      : '';
    const totalAtt = (ev.goingCount || 0) + (ev.interestedCount || 0);
    return `
      <div class="col-sm-6 col-xl-4">
        <div class="card h-100" data-event-card="${escapeHtml(ev._id)}">
          <div class="position-relative">
            <a href="/events/${escapeHtml(ev._id)}"><img alt="${escapeHtml(ev.title)}" class="img-fluid rounded-top w-100" src="${escapeHtml(ev.coverUrl || '/images/events/01.jpg')}" style="height: 170px; object-fit: cover;"/></a>
            ${badge}
          </div>
          <div class="card-body position-relative pt-0 d-flex flex-column">
            <div><a class="btn btn-xs btn-primary mt-n3" href="/events/${escapeHtml(ev._id)}">${escapeHtml(ev.category || 'General')}</a></div>
            <h6 class="mt-3"><a href="/events/${escapeHtml(ev._id)}">${escapeHtml(ev.title)}</a></h6>
            <p class="mb-0 small"><i class="bi bi-calendar-check pe-1"></i> ${escapeHtml(ev.scheduleText || ev.startDate || 'Upcoming')}</p>
            <p class="small mb-2"><i class="bi bi-geo-alt pe-1"></i> ${escapeHtml(ev.location || (ev.isOnline ? (i18n.onlineTab || 'Online') : 'TBA'))}</p>
            <div class="d-flex align-items-center flex-wrap gap-2 mt-auto">
              <ul class="avatar-group list-unstyled align-items-center mb-0 flex-shrink-0">
                ${avatars}${extra}
              </ul>
              <small class="text-secondary js-event-attending-label">${totalAtt} ${escapeHtml(i18n.attendingLower || 'attending')}</small>
            </div>
            <div class="d-flex mt-3 justify-content-between">
              <div class="w-100">
                <input class="btn-check d-block js-event-check" id="${cardCheckId}" type="checkbox" data-event-id="${escapeHtml(ev._id)}" ${isInterested ? 'checked' : ''}/>
                <label class="btn btn-sm btn-outline-success d-block" for="${cardCheckId}"><i class="fa-solid fa-thumbs-up me-1"></i> ${escapeHtml(i18n.interestedBtn || 'Interested')}</label>
              </div>
              <div class="dropdown ms-3">
                <a aria-expanded="false" class="btn btn-sm btn-primary-soft" data-bs-toggle="dropdown" href="#" id="eventShare_${cardCheckId}"><i class="bi bi-share-fill"></i></a>
                <ul aria-labelledby="eventShare_${cardCheckId}" class="dropdown-menu dropdown-menu-end">
                  <li><a class="dropdown-item js-share-dm" href="#" data-event-id="${escapeHtml(ev._id)}" data-share-author="${escapeHtml(ev.category || 'Event')}" data-share-snippet="${escapeHtml(ev.title)}" data-share-thumb="${escapeHtml(ev.coverUrl || '/images/events/01.jpg')}" data-share-url="/events/${escapeHtml(ev._id)}"><i class="bi bi-envelope fa-fw pe-1"></i> ${escapeHtml(i18n.sendViaDm || 'Send via Direct Message')}</a></li>
                  <li><a class="dropdown-item js-event-rsvp" href="#" data-event-id="${escapeHtml(ev._id)}" data-status="going" data-toggle="true"><i class="bi bi-check2-circle fa-fw pe-1"></i> ${isGoing ? escapeHtml(i18n.cancelGoingRsvp || 'Cancel Going RSVP') : escapeHtml(i18n.markAsGoing || 'Mark as Going')}</a></li>
                  <li><a class="dropdown-item js-event-share-feed" href="#" data-event-id="${escapeHtml(ev._id)}" data-title="${escapeHtml(ev.title)}" data-share-snippet="${escapeHtml((ev.scheduleText || '') + ' · ' + (ev.location || i18n.onlineTab || 'Online'))}" data-share-thumb="${escapeHtml(ev.coverUrl || '/images/events/01.jpg')}"><i class="bi bi-bookmark-check fa-fw pe-1"></i> ${escapeHtml(i18n.shareToNewsFeed || 'Share to News Feed')}</a></li>
                  <li><a class="dropdown-item js-event-copy-link" href="#" data-url="/events/${escapeHtml(ev._id)}"><i class="bi bi-link-45deg fa-fw pe-1"></i> ${escapeHtml(i18n.copyEventLink || 'Copy event link')}</a></li>
                  <li><hr class="dropdown-divider"/></li>
                  <li><a class="dropdown-item" href="/event-details-2?id=${escapeHtml(ev._id)}"><i class="bi bi-info-circle fa-fw pe-1"></i> ${escapeHtml(i18n.viewFullSchedule || 'View full schedule')}</a></li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </div>`;
  }

  function renderPostDiscoveryCardHtml(p) {
    const firstMedia = (p.media && p.media[0]) ? p.media[0] : null;
    const mime = firstMedia ? (firstMedia.mimeType || '') : '';
    const pollOpts = (p.type === 'poll' && p.poll && Array.isArray(p.poll.options)) ? p.poll.options : [];
    const totalVotes = pollOpts.reduce((s, o) => s + (o.votesCount || 0), 0);
    const headlineText = p.title || p.content || p.poll?.question || 'View post';
    const isLiked = Boolean(p.viewerReaction && p.viewerReaction !== 'dislike');
    const ownerId = p.authorId?._id || p.authorId || '';
    const authorName = p.authorId ? [p.authorId.firstName, p.authorId.lastName].filter(Boolean).join(' ') : 'Member';
    const thumb = firstMedia ? (firstMedia.thumbUrl || firstMedia.url) : '';

    let topHtml = '';
    if (p.externalVideoUrl) {
      topHtml = `<div class="ratio ratio-16x9 card-img-top overflow-hidden"><iframe allowfullscreen src="${escapeHtml(p.externalVideoUrl)}" title="Embedded video"></iframe></div>`;
    } else if (firstMedia && mime.startsWith('video/')) {
      topHtml = `<div class="ratio ratio-16x9 card-img-top overflow-hidden bg-dark position-relative"><video class="w-100 h-100 object-fit-cover" preload="metadata" muted><source src="${escapeHtml(firstMedia.url)}" type="${escapeHtml(mime || 'video/mp4')}"/></video><div class="position-absolute top-50 start-50 translate-middle"><a class="icon-md bg-danger text-white rounded-circle" href="/posts/${escapeHtml(p._id)}" title="Play video"><i class="bi bi-play-fill fs-5"></i></a></div></div>`;
    } else if (firstMedia) {
      topHtml = `<a class="ratio ratio-16x9 card-img-top overflow-hidden d-block" href="/posts/${escapeHtml(p._id)}"><img alt="Post" class="w-100 h-100 object-fit-cover" src="${escapeHtml(firstMedia.thumbUrl || firstMedia.url)}" loading="lazy"/></a>`;
    } else if (p.type === 'poll' && pollOpts.length) {
      const bars = pollOpts.slice(0, 3).map((opt) => {
        const pct = totalVotes > 0 ? Math.round(((opt.votesCount || 0) / totalVotes) * 100) : 0;
        return `<div><div class="d-flex justify-content-between small text-body mb-1"><span class="text-truncate pe-2">${escapeHtml(opt.text)}</span><span class="fw-semibold flex-shrink-0">${pct}%</span></div><div class="progress" style="height: 5px;"><div class="progress-bar bg-primary" style="width: ${pct}%"></div></div></div>`;
      }).join('');
      topHtml = `<a class="ratio ratio-16x9 card-img-top overflow-hidden d-block text-decoration-none bg-light border-bottom js-poll-preview" href="/posts/${escapeHtml(p._id)}"><div class="p-3 d-flex flex-column justify-content-between h-100"><div class="d-flex justify-content-between align-items-center mb-1"><span class="badge bg-primary bg-opacity-10 text-primary"><i class="bi bi-bar-chart-fill pe-1"></i>Poll</span><small class="text-secondary">${totalVotes} vote${totalVotes === 1 ? '' : 's'}</small></div><div class="vstack gap-2 my-auto">${bars}</div></div></a>`;
    } else {
      topHtml = `<a class="ratio ratio-16x9 card-img-top overflow-hidden d-block text-decoration-none bg-light border-bottom js-post-placeholder" href="/posts/${escapeHtml(p._id)}"><div class="d-flex flex-column align-items-center justify-content-center h-100 p-3 text-center text-secondary"><i class="bi bi-image display-6 opacity-50 mb-1"></i><span class="small fw-semibold opacity-75">No image attached</span></div></a>`;
    }

    return `
      <div class="card h-100 js-post-card" data-post-id="${escapeHtml(p._id)}">
        ${topHtml}
        <div class="card-body d-flex flex-column">
          <a class="text-body d-block overflow-hidden" style="display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; min-height: 2.8em;" href="/posts/${escapeHtml(p._id)}">${escapeHtml(headlineText)}</a>
          <ul class="nav nav-stack flex-wrap small mt-auto pt-3">
            <li class="nav-item"><a class="nav-link js-post-react ${isLiked ? 'active' : ''}" href="#!" data-post-id="${escapeHtml(p._id)}" data-type="like"><i class="bi bi-hand-thumbs-up-fill pe-1"></i>(<span class="js-like-count">${p.likesCount || 0}</span>)</a></li>
            <li class="nav-item"><a class="nav-link" href="/posts/${escapeHtml(p._id)}"><i class="bi bi-chat-fill pe-1"></i>(${p.commentsCount || 0})</a></li>
            <li class="nav-item dropdown ms-sm-auto">
              <a aria-expanded="false" class="nav-link mb-0" data-bs-toggle="dropdown" href="#" id="cardShareAction-${escapeHtml(p._id)}"><i class="bi bi-reply-fill flip-horizontal ps-1"></i>(<span class="js-share-count">${p.sharesCount || 0}</span>)</a>
              <ul aria-labelledby="cardShareAction-${escapeHtml(p._id)}" class="dropdown-menu dropdown-menu-end">
                <li><a class="dropdown-item js-share-dm" href="#" data-post-id="${escapeHtml(p._id)}" data-share-author="${escapeHtml(authorName)}" data-share-snippet="${escapeHtml(headlineText.slice(0, 140))}" data-share-thumb="${escapeHtml(thumb)}" data-share-url="/posts/${escapeHtml(p._id)}"><i class="bi bi-envelope fa-fw pe-2"></i>Send via Direct Message</a></li>
                <li><a class="dropdown-item js-post-save" href="#" data-post-id="${escapeHtml(p._id)}" data-save-mode="bookmark"><i class="bi ${p.viewerSaved ? 'bi-bookmark-check-fill text-primary' : 'bi-bookmark-check'} fa-fw pe-2"></i>${p.viewerSaved ? 'Bookmarked' : 'Bookmark'}</a></li>
                <li><a class="dropdown-item js-copy-link" href="#" data-url="/posts/${escapeHtml(p._id)}"><i class="bi bi-link fa-fw pe-2"></i>Copy link to post</a></li>
                <li><a class="dropdown-item js-open-report" href="#" data-target-type="post" data-target-id="${escapeHtml(p._id)}" data-owner-id="${escapeHtml(ownerId)}"><i class="bi bi-flag fa-fw pe-2"></i>Report post</a></li>
                <li><hr class="dropdown-divider"/></li>
                <li><a class="dropdown-item js-repost-feed" href="#" data-post-id="${escapeHtml(p._id)}" data-share-author="${escapeHtml(authorName)}" data-share-snippet="${escapeHtml(headlineText.slice(0, 140))}" data-share-thumb="${escapeHtml(thumb)}"><i class="bi bi-pencil-square fa-fw pe-2"></i>Share to News Feed</a></li>
              </ul>
            </li>
          </ul>
        </div>
      </div>`;
  }

  window.SocialApp = {
    apiFetch,
    showToast,
    uploadFileToR2,
    subscribeConversationChannel,
    startWebRtcCall,
    startConversationCall,
    joinConversationCall,
    escapeHtml,
    renderEventCardHtml,
    renderPostDiscoveryCardHtml,
    validateChatAttachment,
    renderChatAttachmentPreview,
    renderChatMessageAttachments,
    renderSharedPostCardHtml,
    resolveMessageTranslationHtml,
    initLightboxes,
  };

  function wireInfiniteFeedScroll() {
    document.querySelectorAll('.js-infinite-feed').forEach((sentinel) => {
      const containerSelector = sentinel.dataset.feedContainer;
      const container = containerSelector ? document.querySelector(containerSelector) : null;
      if (!container) return;

      let loading = false;
      let observer = null;

      async function loadNextBatch() {
        if (loading || sentinel.dataset.hasMore !== '1') return;
        loading = true;
        const loadBtn = sentinel.querySelector('.js-feed-load-btn');
        const loadIcon = sentinel.querySelector('.load-icon');
        const loadText = sentinel.querySelector('.load-text');
        if (loadBtn) loadBtn.disabled = true;
        if (loadIcon) loadIcon.classList.remove('d-none');
        if (loadText) loadText.textContent = 'Loading...';

        try {
          const existingIds = Array.from(container.querySelectorAll('.js-post-card[data-post-id]'))
            .map((el) => el.dataset.postId)
            .filter(Boolean);
          const params = new URLSearchParams({
            format: 'html',
            limit: sentinel.dataset.limit || '5',
          });
          if (existingIds.length) params.set('excludeIds', existingIds.join(','));
          if (sentinel.dataset.authorId) params.set('authorId', sentinel.dataset.authorId);
          if (sentinel.dataset.groupId) params.set('groupId', sentinel.dataset.groupId);
          if (sentinel.dataset.category) params.set('category', sentinel.dataset.category);
          if (sentinel.dataset.cursor) params.set('cursor', sentinel.dataset.cursor);

          const data = await apiFetch(`/api/posts?${params.toString()}`);
          if (data.html && data.html.trim()) {
            const temp = document.createElement('div');
            temp.innerHTML = data.html;
            const newNodes = Array.from(temp.children);
            newNodes.forEach((node) => container.appendChild(node));

            if (typeof Plyr !== 'undefined') {
              newNodes.forEach((node) => {
                node.querySelectorAll('.player-html').forEach((v) => {
                  try { new Plyr(v, { captions: { active: true } }); } catch { }
                });
              });
            }
            if (typeof GLightbox !== 'undefined') {
              try { GLightbox({ selector: '*[data-glightbox]' }); } catch { }
            }
            hydrateMissingVideoPosters(container);
          }

          sentinel.dataset.cursor = data.nextCursor || '';
          const hasMore = Boolean(data.hasMore && data.count > 0);
          sentinel.dataset.hasMore = hasMore ? '1' : '0';

          if (!hasMore) {
            if (observer) observer.disconnect();
            sentinel.innerHTML = '<p class="text-secondary small text-center my-2">You have reached the end of the feed.</p>';
            return;
          }
        } catch (err) {
          showToast(err.message, 'danger');
        } finally {
          loading = false;
          if (loadBtn) loadBtn.disabled = false;
          if (loadIcon) loadIcon.classList.add('d-none');
          if (loadText) loadText.textContent = 'Load more';
        }
      }

      sentinel.addEventListener('click', (e) => {
        if (e.target.closest('.js-feed-load-btn')) {
          e.preventDefault();
          loadNextBatch();
        }
      });

      if ('IntersectionObserver' in window) {
        observer = new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            loadNextBatch();
          }
        }, { rootMargin: '320px 0px' });
        observer.observe(sentinel);
      }
    });
  }

  function initPickersInRoot(root = document) {
    if (typeof flatpickr === 'undefined') return;
    root.querySelectorAll('.flatpickr').forEach((item) => {
      if (item._flatpickr) return;
      const mode = item.getAttribute('data-mode') === 'multiple' ? 'multiple' : item.getAttribute('data-mode') === 'range' ? 'range' : 'single';
      const enableTime = item.getAttribute('data-enabletime') === 'true' || item.getAttribute('data-enableTime') === 'true';
      const noCalendar = item.getAttribute('data-nocalendar') === 'true' || item.getAttribute('data-noCalendar') === 'true';
      const inline = item.getAttribute('data-inline') === 'true';
      const dateFormat = item.getAttribute('data-date-format') || (noCalendar || enableTime ? 'h:i K' : 'Y-m-d');
      const modalHost = item.closest('.modal');
      const opts = {
        mode,
        enableTime,
        noCalendar,
        inline,
        animate: false,
        allowInput: true,
        position: item.getAttribute('data-position') || 'auto',
        dateFormat,
        minuteIncrement: Number(item.getAttribute('data-minute-increment') || 15),
        disableMobile: true,
      };
      if (item.getAttribute('data-min-date')) opts.minDate = item.getAttribute('data-min-date');
      if (modalHost) opts.appendTo = modalHost;
      flatpickr(item, opts);
    });
  }

  function ensureFlatpickrLoaded(cb) {
    if (!document.querySelector('link[href*="flatpickr.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/vendor/flatpickr/dist/flatpickr.css';
      document.head.appendChild(link);
    }
    if (typeof flatpickr !== 'undefined') {
      cb();
      return;
    }
    if (document.querySelector('script[src*="flatpickr.min.js"]')) return;
    const scr = document.createElement('script');
    scr.src = '/vendor/flatpickr/dist/flatpickr.min.js';
    scr.onload = cb;
    document.body.appendChild(scr);
  }

  function wireEventTimePickers() {
    if (document.querySelector('.flatpickr')) {
      ensureFlatpickrLoaded(() => initPickersInRoot(document));
    }
    const evModal = document.getElementById('modalCreateEvents');
    if (evModal) {
      evModal.addEventListener('shown.bs.modal', () => {
        ensureFlatpickrLoaded(() => initPickersInRoot(evModal));
      });
    }
  }

  /* ============================================================
     GEOLOCATION, MAPS & SILENT LOCATION SYNC (DoctorHub Exact Logic)
  ============================================================ */
  const GEO_COOKIE_NAME = 'social_user_geo';
  const GEO_STORAGE_KEY = 'social_user_geo';
  const GEO_EVENT_NAME = 'social:user-geo-updated';
  const GEO_STALE_MS = 15 * 60 * 1000;
  const GEO_SOURCE_PRIORITY = { manual: 4, gps: 3, browser: 2, edge: 1, ip: 1 };

  function isValidGeoPair(lat, lng) {
    const nLat = Number(lat);
    const nLng = Number(lng);
    return Number.isFinite(nLat) && Number.isFinite(nLng) && nLat >= -90 && nLat <= 90 && nLng >= -180 && nLng <= 180 && (Math.abs(nLat) > 0.001 || Math.abs(nLng) > 0.001);
  }

  function calculateDistanceKm(lat1, lon1, lat2, lon2) {
    const R = 6371;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(Number(lat2) - Number(lat1));
    const dLon = toRad(Number(lon2) - Number(lon1));
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
      + Math.cos(toRad(Number(lat1))) * Math.cos(toRad(Number(lat2))) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 100) / 100;
  }

  function decodeUserGeoRaw(raw) {
    if (!raw || typeof raw !== 'string') return null;
    try {
      const parsed = JSON.parse(raw.startsWith('{') ? raw : decodeURIComponent(raw));
      if (!isValidGeoPair(parsed.lat, parsed.lng)) return null;
      if (!['gps', 'browser', 'manual'].includes(parsed.source)) return null;
      return {
        lat: Number(parsed.lat),
        lng: Number(parsed.lng),
        label: parsed.label || '',
        city: parsed.city || '',
        state: parsed.state || '',
        country: parsed.country || '',
        source: parsed.source,
        accuracyMeters: typeof parsed.accuracyMeters === 'number' ? parsed.accuracyMeters : undefined,
        ts: Number(parsed.ts || Date.now()),
      };
    } catch { return null; }
  }

  function readUserGeoClient() {
    const prefix = `${GEO_COOKIE_NAME}=`;
    for (const part of (document.cookie || '').split(';')) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        const hit = decodeUserGeoRaw(trimmed.slice(prefix.length));
        if (hit) return hit;
      }
    }
    try {
      return decodeUserGeoRaw(window.localStorage.getItem(GEO_STORAGE_KEY));
    } catch { return null; }
  }

  function persistUserGeoClient(geo) {
    if (!isValidGeoPair(geo?.lat, geo?.lng)) return null;
    const payload = {
      lat: Math.round(Number(geo.lat) * 1e6) / 1e6,
      lng: Math.round(Number(geo.lng) * 1e6) / 1e6,
      label: String(geo.label || '').slice(0, 140),
      city: String(geo.city || '').slice(0, 60),
      state: String(geo.state || '').slice(0, 60),
      country: String(geo.country || '').slice(0, 60),
      source: ['gps', 'browser', 'manual'].includes(geo.source) ? geo.source : 'gps',
      accuracyMeters: typeof geo.accuracyMeters === 'number' ? Math.round(geo.accuracyMeters) : undefined,
      ts: geo.ts || Date.now(),
    };
    const encoded = encodeURIComponent(JSON.stringify(payload));
    const maxAge = 60 * 60 * 24 * 7;
    document.cookie = `${GEO_COOKIE_NAME}=${encoded}; path=/; max-age=${maxAge}; SameSite=Lax`;
    try { window.localStorage.setItem(GEO_STORAGE_KEY, JSON.stringify(payload)); } catch { }
    window.dispatchEvent(new CustomEvent(GEO_EVENT_NAME, { detail: payload }));
    return payload;
  }

  function shouldUpgradeGeo(existing, candidate) {
    if (!existing) return true;
    const ageMs = Date.now() - Number(existing.ts || 0);
    if (ageMs > GEO_STALE_MS && GEO_SOURCE_PRIORITY[candidate.source] >= GEO_SOURCE_PRIORITY[existing.source]) return true;
    if (GEO_SOURCE_PRIORITY[candidate.source] > GEO_SOURCE_PRIORITY[existing.source]) return true;
    if (candidate.source === existing.source) {
      if (typeof candidate.accuracyMeters === 'number' && typeof existing.accuracyMeters === 'number' && candidate.accuracyMeters < existing.accuracyMeters * 0.75) return true;
      return calculateDistanceKm(existing.lat, existing.lng, candidate.lat, candidate.lng) > 0.25;
    }
    return false;
  }

  function watchBrowserPosition(totalTimeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      let best = null;
      let settled = false;
      let refineTimer = null;
      let hardTimer = null;
      const cleanup = (wid) => {
        try { navigator.geolocation.clearWatch(wid); } catch { }
        if (hardTimer) clearTimeout(hardTimer);
        if (refineTimer) clearTimeout(refineTimer);
      };
      const watchId = navigator.geolocation.watchPosition(
        (pos) => {
          if (settled) return;
          const acc = Number(pos.coords.accuracy || 999999);
          if (!best || acc < Number(best.coords.accuracy || 999999)) best = pos;
          if (acc <= 250) {
            settled = true;
            cleanup(watchId);
            resolve(pos);
            return;
          }
          if (!refineTimer) {
            refineTimer = setTimeout(() => {
              if (!settled && best) {
                settled = true;
                cleanup(watchId);
                resolve(best);
              }
            }, 2500);
          }
        },
        (err) => {
          if (settled) return;
          if (best) {
            settled = true;
            cleanup(watchId);
            resolve(best);
            return;
          }
          settled = true;
          cleanup(watchId);
          reject(err);
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: totalTimeoutMs }
      );
      hardTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup(watchId);
        if (best) resolve(best);
        else reject(new Error('GPS timeout'));
      }, totalTimeoutMs);
    });
  }

  function getStandardBrowserPosition(timeoutMs = 12000) {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: false,
        maximumAge: 30000,
        timeout: timeoutMs,
      });
    });
  }

  async function reverseAndPersistGeo(lat, lng, source, accuracyMeters) {
    let item = null;
    try {
      const res = await fetch(`/api/location/geocode?mode=reverse&lat=${encodeURIComponent(lat)}&lng=${encodeURIComponent(lng)}`, { cache: 'no-store' });
      const data = await res.json();
      if (data?.status && data.result) item = data.result;
    } catch { }
    const label = item?.formatted_address || item?.display_name || `${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}`;
    const stored = persistUserGeoClient({
      lat,
      lng,
      label,
      city: item?.city_name || '',
      state: item?.state_name || '',
      country: item?.country_name || '',
      source,
      accuracyMeters,
      ts: Date.now(),
    });
    apiFetch('/api/location/sync', {
      method: 'POST',
      body: JSON.stringify({ ...stored, mode: 'detected', timeZone: getBrowserTimeZone() }),
    }).catch(() => {});
    return { ok: true, geo: stored, result: item };
  }

  async function resolveCurrentClientLocation() {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      return { ok: false, message: 'Browser geolocation is unavailable.' };
    }
    try {
      const pos = await watchBrowserPosition(15000);
      return await reverseAndPersistGeo(pos.coords.latitude, pos.coords.longitude, 'gps', pos.coords.accuracy);
    } catch (err1) {
      if (err1 && Number(err1.code) === 1) {
        return { ok: false, denied: true, message: 'Location permission was denied. Allow location access in your browser bar.' };
      }
      try {
        const pos2 = await getStandardBrowserPosition(12000);
        return await reverseAndPersistGeo(pos2.coords.latitude, pos2.coords.longitude, 'browser', pos2.coords.accuracy);
      } catch (err2) {
        if (err2 && Number(err2.code) === 1) {
          return { ok: false, denied: true, message: 'Location permission was denied. Allow location access in your browser bar.' };
        }
        return { ok: false, message: 'Could not lock device location. Type your address manually.' };
      }
    }
  }

  function wireGeoPickerBoxes() {
    document.querySelectorAll('.js-geo-picker-box').forEach((box) => {
      if (box.dataset.geoWired === '1') return;
      box.dataset.geoWired = '1';

      const addrInput = box.querySelector('.js-geo-address-input');
      const latInput = box.querySelector('.js-geo-lat');
      const lngInput = box.querySelector('.js-geo-lng');
      const cityInput = box.querySelector('.js-geo-city');
      const stateInput = box.querySelector('.js-geo-state');
      const countryInput = box.querySelector('.js-geo-country');
      const postcodeInput = box.querySelector('.js-geo-postcode');
      const suggestMenu = box.querySelector('.js-geo-suggestions');
      const locateBtn = box.querySelector('.js-geo-locate-btn');
      const pinBtn = box.querySelector('.js-geo-pin-btn');
      const modalOrForm = box.closest('.modal, form') || document;
      const mapFrame = modalOrForm.querySelector('#createEventMapFrame, #createAdMapFrame, .js-geo-map-frame');
      const mapLoader = modalOrForm.querySelector('.kivi-map-loader');
      const toolbarLabel = modalOrForm.querySelector('.js-geo-toolbar-label');
      const externalLink = modalOrForm.querySelector('.js-geo-external-link');
      const statusBadge = box.querySelector('.js-geo-status-badge');

      const applySelection = (item) => {
        if (!item) return;
        const label = item.formatted_address || item.display_name || addrInput?.value || '';
        if (addrInput && label) addrInput.value = label;
        if (latInput) latInput.value = item.latitude || item.lat || '';
        if (lngInput) lngInput.value = item.longitude || item.lng || '';
        if (cityInput) cityInput.value = item.city_name || item.city || '';
        if (stateInput) stateInput.value = item.state_name || item.state || '';
        if (countryInput) countryInput.value = item.country_name || item.country || '';
        if (postcodeInput) postcodeInput.value = item.postcode || '';
        if (statusBadge) statusBadge.classList.remove('d-none');

        const qLat = item.latitude || item.lat;
        const qLng = item.longitude || item.lng;
        const mapQ = isValidGeoPair(qLat, qLng) ? `${qLat},${qLng}` : label;
        if (mapFrame && mapQ) {
          if (mapLoader) mapLoader.classList.remove('d-none');
          mapFrame.src = `https://maps.google.com/maps?q=${encodeURIComponent(mapQ)}&t=&z=15&ie=UTF8&iwloc=&output=embed`;
          mapFrame.onload = () => { if (mapLoader) mapLoader.classList.add('d-none'); };
        }
        if (toolbarLabel && label) {
          toolbarLabel.innerHTML = `<i class="bi bi-geo-alt-fill text-primary me-1"></i>${escapeHtml(label)}${qLat && qLng ? ` <span class="text-secondary">(${Number(qLat).toFixed(4)}, ${Number(qLng).toFixed(4)})</span>` : ''}`;
        }
        if (externalLink && mapQ) {
          externalLink.href = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQ)}`;
        }
      };

      const fetchSuggest = async (q, autoPickFirst = false) => {
        if (!q || q.trim().length < 2) {
          if (suggestMenu) suggestMenu.classList.add('d-none');
          return;
        }
        try {
          const res = await fetch(`/api/location/geocode?mode=search&q=${encodeURIComponent(q.trim())}`);
          const data = await res.json();
          const list = Array.isArray(data?.results) ? data.results : [];
          if (autoPickFirst && list[0]) {
            applySelection(list[0]);
            if (suggestMenu) suggestMenu.classList.add('d-none');
            return;
          }
          if (!suggestMenu) return;
          if (!list.length) {
            suggestMenu.classList.add('d-none');
            return;
          }
          suggestMenu.innerHTML = list.map((item, idx) => `
            <button type="button" class="kivi-suggest-item" data-idx="${idx}">
              <div class="fw-semibold text-truncate"><i class="bi bi-geo-alt text-primary me-1"></i>${escapeHtml(item.formatted_address || item.display_name)}</div>
              ${(item.city_name || item.state_name) ? `<div class="smaller text-secondary ps-3">${escapeHtml([item.city_name, item.state_name, item.country_name].filter(Boolean).join(', '))}</div>` : ''}
            </button>
          `).join('');
          suggestMenu._items = list;
          suggestMenu.classList.remove('d-none');
        } catch { }
      };

      let debounceTimer = null;
      addrInput?.addEventListener('input', () => {
        if (latInput) latInput.value = '';
        if (lngInput) lngInput.value = '';
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => fetchSuggest(addrInput.value, false), 320);
      });

      suggestMenu?.addEventListener('click', (ev) => {
        const btn = ev.target.closest('.kivi-suggest-item');
        if (!btn) return;
        const item = (suggestMenu._items || [])[Number(btn.dataset.idx)];
        if (item) applySelection(item);
        suggestMenu.classList.add('d-none');
      });

      document.addEventListener('click', (ev) => {
        if (!box.contains(ev.target) && suggestMenu) suggestMenu.classList.add('d-none');
      });

      pinBtn?.addEventListener('click', async () => {
        if (!addrInput?.value?.trim()) return;
        await fetchSuggest(addrInput.value, true);
      });

      locateBtn?.addEventListener('click', async () => {
        const origHtml = locateBtn.innerHTML;
        locateBtn.disabled = true;
        locateBtn.innerHTML = '<span class="spinner-border spinner-border-sm"></span>';
        const res = await resolveCurrentClientLocation();
        locateBtn.disabled = false;
        locateBtn.innerHTML = origHtml;
        if (!res.ok) {
          showToast(res.message || 'Could not detect location.', 'warning');
          return;
        }
        applySelection({
          formatted_address: res.geo.label,
          latitude: String(res.geo.lat),
          longitude: String(res.geo.lng),
          city_name: res.geo.city,
          state_name: res.geo.state,
          country_name: res.geo.country,
        });
        showToast('Exact GPS location pinned!', 'success');
      });
    });
  }

  function wireDualEventMaps() {
    const updateWidget = (shell, userGeo) => {
      const evLat = Number(shell.dataset.eventLat);
      const evLng = Number(shell.dataset.eventLng);
      const evAddr = shell.dataset.eventAddress || 'Lagos, Nigeria';
      const distEl = shell.querySelector('.js-dual-distance-text');
      const dirLink = shell.querySelector('.js-dual-directions-link');
      const destQuery = isValidGeoPair(evLat, evLng) ? `${evLat},${evLng}` : evAddr;
      if (userGeo && isValidGeoPair(userGeo.lat, userGeo.lng)) {
        if (dirLink) {
          dirLink.href = `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(`${userGeo.lat},${userGeo.lng}`)}&destination=${encodeURIComponent(destQuery)}`;
        }
        if (distEl && isValidGeoPair(evLat, evLng)) {
          const km = calculateDistanceKm(userGeo.lat, userGeo.lng, evLat, evLng);
          distEl.innerHTML = `<i class="bi bi-compass text-primary me-1"></i>${km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`} from your location`;
        }
      }
    };

    document.querySelectorAll('.js-dual-event-map').forEach((shell) => {
      if (shell.dataset.wired === '1') return;
      shell.dataset.wired = '1';
      const existingGeo = readUserGeoClient();
      if (existingGeo) updateWidget(shell, existingGeo);

      shell.querySelector('.js-dual-spot-me')?.addEventListener('click', async () => {
        const res = await resolveCurrentClientLocation();
        if (!res.ok) {
          showToast(res.message || 'Location permission needed for distance.', 'warning');
          return;
        }
        updateWidget(shell, res.geo);
        showToast('Your distance & route directions updated!', 'success');
      });
    });

    // Dark Map Filter toggle pill
    document.addEventListener('click', (e) => {
      const toggle = e.target.closest('.js-map-theme-toggle');
      if (!toggle) return;
      const viewport = toggle.closest('.kivi-map-viewport');
      if (!viewport) return;
      const themed = viewport.classList.toggle('kivi-map-viewport--themed');
      const label = toggle.querySelector('span');
      if (label) label.textContent = themed ? 'Dark Map' : 'Standard Map';
    });

    window.addEventListener(GEO_EVENT_NAME, (ev) => {
      document.querySelectorAll('.js-dual-event-map').forEach((shell) => updateWidget(shell, ev.detail));
    });
  }

  async function refreshFeedIfLocationShifted(newGeo) {
    const container = document.getElementById('feedPostsContainer');
    if (!container || window.scrollY > 240) return;
    const serverGeo = window.__VIEWER_GEO__;
    const shifted = !serverGeo || !isValidGeoPair(serverGeo.lat, serverGeo.lng)
      || calculateDistanceKm(serverGeo.lat, serverGeo.lng, newGeo.lat, newGeo.lng) > 3;
    if (!shifted) return;

    try {
      window.__VIEWER_GEO__ = newGeo;
      const res = await apiFetch('/api/posts?format=html&limit=5');
      if (res?.html && window.scrollY <= 240) {
        container.innerHTML = res.html;
        const sent = document.getElementById('feedInfiniteSentinel');
        if (sent && res.nextCursor) sent.dataset.cursor = res.nextCursor;
        if (sent) sent.dataset.hasMore = res.hasMore ? '1' : '0';
      }
    } catch { }
  }

  async function runSilentLocationSync() {
    syncBrowserTimeZoneCookie();
    const existing = readUserGeoClient();
    const isFresh = Boolean(existing && Date.now() - Number(existing.ts || 0) < GEO_STALE_MS);

    // Passive edge-header check on initial load when no client geo exists yet
    if (!existing) {
      try {
        const edgeRes = await fetch('/api/location/detect', { cache: 'no-store' });
        const edgeData = await edgeRes.json();
        if (edgeData?.location && isValidGeoPair(edgeData.location.lat, edgeData.location.lng)) {
          await apiFetch('/api/location/sync', {
            method: 'POST',
            body: JSON.stringify({ ...edgeData.location, source: 'browser', mode: 'detected', timeZone: getBrowserTimeZone() }),
          }).catch(() => {});
        }
      } catch { }
    }

    if (isFresh) return;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return;

    try {
      let state = 'prompt';
      if (navigator.permissions && navigator.permissions.query) {
        const perm = await navigator.permissions.query({ name: 'geolocation' });
        state = perm.state;
      }
      // Run completely silently when already granted (never blocks UX or surprises with error popups)
      if (state === 'granted') {
        const res = await resolveCurrentClientLocation();
        if (res.ok && res.geo && shouldUpgradeGeo(existing, res.geo)) {
          await refreshFeedIfLocationShifted(res.geo);
        }
      }
    } catch { }
  }

  function wireTouchKeyboardSafety() {
    const updateViewportVars = () => {
      const vv = window.visualViewport;
      if (vv) {
        const kbOffset = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
        document.documentElement.style.setProperty('--kb-offset', `${kbOffset}px`);
        document.documentElement.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
      } else {
        document.documentElement.style.setProperty('--kb-offset', '0px');
        document.documentElement.style.setProperty('--vvh', '100dvh');
      }
    };

    updateViewportVars();
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateViewportVars);
      window.visualViewport.addEventListener('scroll', updateViewportVars);
    }
    window.addEventListener('resize', updateViewportVars);

    const isTouchCapable = () =>
      (window.matchMedia && window.matchMedia('(pointer: coarse)').matches)
      || 'ontouchstart' in window
      || (navigator.maxTouchPoints || 0) > 0
      || window.innerWidth < 992;

    const ensureFocusedInputVisible = (target) => {
      if (!target || typeof target.getBoundingClientRect !== 'function') return;
      const vv = window.visualViewport;
      const visibleTop = (vv ? vv.offsetTop : 0) + 64;
      const visibleBottom = (vv ? vv.height : window.innerHeight) - 18;
      const rect = target.getBoundingClientRect();
      if (rect.bottom > visibleBottom || rect.top < visibleTop) {
        try {
          target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
        } catch {
          target.scrollIntoView(false);
        }
      }
    };

    document.addEventListener('focusin', (e) => {
      const target = e.target;
      if (!target || !target.matches('input, textarea, select, [contenteditable="true"]')) return;
      if (!isTouchCapable()) return;
      setTimeout(() => {
        updateViewportVars();
        if (document.activeElement === target) ensureFocusedInputVisible(target);
      }, 180);
      setTimeout(() => {
        updateViewportVars();
        if (document.activeElement === target) ensureFocusedInputVisible(target);
      }, 380);
    });

    document.addEventListener('focusout', () => {
      setTimeout(updateViewportVars, 150);
    });
  }

  function observeSponsoredCards() {
    if (typeof IntersectionObserver !== 'undefined') {
      const seenAds = new Set();
      const adObs = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const card = entry.target;
          const postId = card.dataset.postId;
          if (!postId || seenAds.has(postId)) return;
          seenAds.add(postId);
          fetch('/api/ads/track', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken },
            body: JSON.stringify({ postId, campaignId: card.dataset.adId || null, metric: 'impressions', _csrf: csrfToken }),
          }).catch(() => {});
        });
      }, { threshold: 0.45 });
      document.querySelectorAll('.js-sponsored-card[data-post-id]').forEach((el) => adObs.observe(el));
    }
  }

  function wireSponsoredTracking() {
    if (!window.__babagangAdClickBound) {
      window.__babagangAdClickBound = true;
      document.addEventListener('click', (e) => {
        const adLink = e.target.closest('.js-ad-click');
        if (!adLink) return;
        const payload = JSON.stringify({
          postId: adLink.dataset.postId || null,
          campaignId: adLink.dataset.adId || null,
          metric: 'clicks',
          _csrf: csrfToken,
        });
        if (navigator.sendBeacon) {
          const blob = new Blob([payload], { type: 'application/json' });
          navigator.sendBeacon('/api/ads/track', blob);
        } else {
          fetch('/api/ads/track', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrfToken }, body: payload, keepalive: true }).catch(() => {});
        }
      });
    }
    observeSponsoredCards();
  }

  function wireHorizontalMouseScroll() {
    const horizontalSelector = '.storiesWrapper, .stories.carousel, .scroll-enable, .overflow-x-auto, .nav-bottom-line';
    const sliderCooldown = new WeakMap();

    document.addEventListener('wheel', (e) => {
      if (e.ctrlKey) return;

      // 1) Tiny Slider horizontal mouse-wheel / trackpad / Shift+Wheel support
      const tnsOuter = e.target.closest('.tns-outer');
      if (tnsOuter) {
        const useDelta = Math.abs(e.deltaX) > Math.abs(e.deltaY)
          ? e.deltaX
          : (e.shiftKey ? e.deltaY : 0);
        if (Math.abs(useDelta) >= 4) {
          const btnSelector = useDelta > 0 ? '[data-controls="next"]' : '[data-controls="prev"]';
          const btn = tnsOuter.querySelector(`.tns-controls ${btnSelector}`);
          if (btn && !btn.disabled) {
            e.preventDefault();
            const now = Date.now();
            const last = sliderCooldown.get(tnsOuter) || 0;
            if (now - last > 180) {
              sliderCooldown.set(tnsOuter, now);
              btn.click();
            }
            return;
          }
        }
      }

      // 2) Native horizontal scrollers (Stories carousel, tab bars, overflow strips)
      const box = e.target.closest(horizontalSelector);
      if (!box) return;
      const maxScroll = box.scrollWidth - box.clientWidth;
      if (maxScroll <= 2) return;

      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (!delta) return;

      const canScrollRight = delta > 0 && box.scrollLeft < maxScroll - 1;
      const canScrollLeft = delta < 0 && box.scrollLeft > 1;
      if (canScrollRight || canScrollLeft) {
        e.preventDefault();
        box.scrollLeft += delta;
      }
    }, { passive: false });

    // Click-drag horizontal scrolling for mouse users on story & scroll-enable strips
    let dragEl = null;
    let startX = 0;
    let startScrollLeft = 0;
    let moved = false;

    document.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      const box = e.target.closest('.storiesWrapper, .stories.carousel, .scroll-enable');
      if (!box || box.scrollWidth <= box.clientWidth + 2) return;
      dragEl = box;
      startX = e.clientX;
      startScrollLeft = box.scrollLeft;
      moved = false;
      box.classList.add('is-dragging-scroll');
    });

    document.addEventListener('mousemove', (e) => {
      if (!dragEl) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) > 5) moved = true;
      if (moved) {
        dragEl.scrollLeft = startScrollLeft - dx;
      }
    });

    document.addEventListener('mouseup', () => {
      if (!dragEl) return;
      const wasMoved = moved;
      dragEl.classList.remove('is-dragging-scroll');
      if (wasMoved) {
        const suppressClick = (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        dragEl.addEventListener('click', suppressClick, { capture: true, once: true });
        setTimeout(() => dragEl?.removeEventListener('click', suppressClick, { capture: true }), 80);
      }
      dragEl = null;
      moved = false;
    });
  }

  function wireStoryModalUx() {
    const modalEl = document.getElementById('modalCreateStory');
    if (!modalEl) return;
    const storyForm = modalEl.querySelector('.js-story-create-form');
    const quickInput = document.getElementById('storyQuickFileInput');
    const prevWrap = document.getElementById('storyLocalPreviewWrap');
    const prevImg = document.getElementById('storyLocalPreviewImg');
    const prevVid = document.getElementById('storyLocalPreviewVid');
    const statusBadge = document.getElementById('storyUploadStatusBadge');
    const clearBtn = document.getElementById('storyClearMediaBtn');
    const submitBtn = document.getElementById('storySubmitBtn');
    const dzBox = document.getElementById('storyDropzoneBox');

    function showLocalStoryPreview(file, state = 'uploading', uploaded = null) {
      if (!prevWrap) return;
      if (!file) {
        prevWrap.classList.add('d-none');
        prevImg?.classList.add('d-none');
        prevVid?.classList.add('d-none');
        if (prevVid) { prevVid.pause(); prevVid.removeAttribute('src'); }
        if (storyForm) storyForm._quickUploadedMedia = null;
        if (dzBox) dzBox._uploadedMedia = [];
        return;
      }
      prevWrap.classList.remove('d-none');
      const isVid = String(file.type || '').startsWith('video/');
      if (!prevWrap.dataset.objectUrl || state === 'uploading') {
        try { if (prevWrap.dataset.objectUrl) URL.revokeObjectURL(prevWrap.dataset.objectUrl); } catch { }
        prevWrap.dataset.objectUrl = URL.createObjectURL(file);
      }
      if (isVid) {
        prevImg?.classList.add('d-none');
        if (prevVid) {
          if (prevVid.src !== prevWrap.dataset.objectUrl) prevVid.src = prevWrap.dataset.objectUrl;
          prevVid.classList.remove('d-none');
        }
      } else {
        prevVid?.classList.add('d-none');
        if (prevImg) {
          prevImg.src = prevWrap.dataset.objectUrl;
          prevImg.classList.remove('d-none');
        }
      }
      if (statusBadge) {
        statusBadge.textContent = state === 'ready'
          ? 'Ready to share'
          : state === 'error'
            ? 'Upload failed'
            : (isVid ? 'Processing & uploading video...' : 'Uploading photo...');
        statusBadge.className = `badge position-absolute top-0 start-0 m-2 ${state === 'ready' ? 'bg-success' : state === 'error' ? 'bg-danger' : 'bg-dark bg-opacity-75 text-white'}`;
      }
      if (submitBtn) submitBtn.disabled = state === 'uploading';
      if (uploaded && storyForm) storyForm._quickUploadedMedia = uploaded;
    }

    window.__onStoryLocalPreview = showLocalStoryPreview;

    quickInput?.addEventListener('change', async function () {
      const f = this.files?.[0];
      if (!f) return;
      showLocalStoryPreview(f, 'uploading');
      try {
        const up = await uploadFileToR2(f, 'story');
        if (dzBox) dzBox._uploadedMedia = [up];
        showLocalStoryPreview(f, 'ready', up);
        showToast('Story media ready!', 'success');
      } catch (err) {
        showLocalStoryPreview(f, 'error');
        showToast(err.message || 'Story upload failed.', 'danger');
      }
    });

    clearBtn?.addEventListener('click', () => {
      if (quickInput) quickInput.value = '';
      try { dzBox?.dropzone?.removeAllFiles(true); } catch { }
      showLocalStoryPreview(null);
      if (submitBtn) submitBtn.disabled = false;
    });

    async function refreshMyActiveStories() {
      const listEl = document.getElementById('myActiveStoriesList');
      const countEl = document.getElementById('myActiveStoriesCount');
      if (!listEl || !currentUserId) return;
      try {
        const data = await apiFetch('/api/stories/mine');
        const items = data.items || [];
        if (countEl) countEl.textContent = String(items.length);
        if (!items.length) {
          listEl.innerHTML = '<p class="small text-secondary mb-0">No active status items yet.</p>';
          return;
        }
        listEl.innerHTML = items.map((it) => {
          const isVid = it.type === 'video';
          const thumbOk = it.hasImageThumb !== false && it.preview && !/\.(mp4|webm|mov|m4v|ogv|3gp)(\?|$)/i.test(it.preview);
          const thumbMediaHtml = thumbOk
            ? `<img src="${escapeHtml(it.preview)}" alt="" class="rounded w-100 h-100" style="object-fit:cover;"/>`
            : isVid && it.src
              ? `<video src="${escapeHtml(it.src)}#t=0.5" muted playsinline preload="metadata" disablepictureinpicture class="story-video-snapshot rounded"></video>`
              : `<img src="/images/avatar/placeholder.jpg" alt="" class="rounded w-100 h-100" style="object-fit:cover;"/>`;
          return `
          <div class="d-flex align-items-center justify-content-between gap-2 p-2 border rounded">
            <div class="d-flex align-items-center gap-2 overflow-hidden">
              <div class="position-relative flex-shrink-0" style="width:42px;height:42px;">
                ${thumbMediaHtml}
                ${isVid ? '<span class="position-absolute top-50 start-50 translate-middle badge rounded-pill bg-dark bg-opacity-75 p-1" style="line-height:1;pointer-events:none;"><i class="bi bi-play-fill"></i></span>' : ''}
              </div>
              <div class="overflow-hidden">
                <div class="small fw-semibold text-truncate">${isVid ? 'Video status' : 'Photo status'} · ${formatLocalShortTime(it.createdAt)}</div>
                <div class="smaller text-secondary">${it.viewsCount || 0} ${(it.viewsCount === 1 ? 'view' : 'views')}</div>
              </div>
            </div>
            <div class="d-flex align-items-center gap-1 flex-shrink-0">
              <button type="button" class="btn btn-xs btn-primary-soft js-open-story-viewers" data-story-id="${escapeHtml(it.storyId)}" data-item-id="${escapeHtml(it.id)}" title="Who viewed">
                <i class="bi bi-eye-fill me-1"></i>${it.viewsCount || 0}
              </button>
              <button type="button" class="btn btn-xs btn-danger-soft js-delete-story-slide" data-story-id="${escapeHtml(it.storyId)}" data-item-id="${escapeHtml(it.id)}" title="Delete status">
                <i class="bi bi-trash"></i>
              </button>
            </div>
          </div>
        `;
        }).join('');
      } catch { }
    }

    window.refreshMyActiveStories = refreshMyActiveStories;
    modalEl.addEventListener('shown.bs.modal', refreshMyActiveStories);

    window.openStoryViewersModal = async function (storyId, itemId) {
      const mEl = document.getElementById('modalStoryViewers');
      const listEl = document.getElementById('storyViewersList');
      const badgeEl = document.getElementById('storyViewersTotalBadge');
      if (!mEl || !listEl) return;
      listEl.innerHTML = '<li class="list-group-item text-secondary small text-center py-3">Loading viewers...</li>';
      bootstrap.Modal.getOrCreateInstance(mEl).show();
      try {
        const res = await apiFetch(`/api/stories/${encodeURIComponent(storyId)}/items/${encodeURIComponent(itemId)}/viewers`);
        if (badgeEl) badgeEl.textContent = String(res.viewsCount || 0);
        const viewers = res.viewers || [];
        if (!viewers.length) {
          listEl.innerHTML = '<li class="list-group-item text-secondary small text-center py-3">No views yet.</li>';
          return;
        }
        listEl.innerHTML = viewers.map((v) => `
          <li class="list-group-item d-flex align-items-center gap-2 py-2">
            <a href="/u/${escapeHtml(v.username)}" class="avatar avatar-sm flex-shrink-0">
              <img src="${escapeHtml(v.avatarUrl || '/images/avatar/placeholder.jpg')}" alt="" class="avatar-img rounded-circle"/>
            </a>
            <div class="overflow-hidden flex-grow-1">
              <a href="/u/${escapeHtml(v.username)}" class="fw-semibold fs-6 text-body d-block text-truncate">${escapeHtml(v.fullName)}${v.isVerified ? '<i class="bi bi-patch-check-fill text-success small ms-1"></i>' : ''}</a>
              <div class="small text-secondary text-truncate">@${escapeHtml(v.username)}${v.viewedAt ? ' · ' + formatLocalShortTime(v.viewedAt) : ''}</div>
            </div>
          </li>
        `).join('');
      } catch (err) {
        listEl.innerHTML = `<li class="list-group-item text-danger small text-center py-3">${escapeHtml(err.message)}</li>`;
      }
    };
  }

  function wirePwaRegistration() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
      });
    }

    const isStandalone = window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true;
    const isDismissed = () => localStorage.getItem('babagang_pwa_prompt_dismissed') === '1';

    function showInstallPopup(deferredEvent) {
      if (isStandalone || isDismissed() || document.getElementById('pwaInstallPopupCard')) return;
      const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent || '');
      if (!deferredEvent && !isIos) return;

      const card = document.createElement('div');
      card.id = 'pwaInstallPopupCard';
      card.className = 'card shadow-lg border p-3 pwa-install-popup';
      card.innerHTML = `
        <div class="d-flex align-items-start gap-2">
          <img src="/images/pwa/icon-192.png" alt="Grovia" class="rounded-2 flex-shrink-0" style="width:40px;height:40px;object-fit:cover;"/>
          <div class="flex-grow-1 overflow-hidden">
            <div class="d-flex align-items-center justify-content-between gap-2">
              <h6 class="mb-0 fs-6 fw-semibold">Install Grovia App</h6>
              <button type="button" class="btn-close btn-close-sm" id="pwaInstallCloseBtn" aria-label="Close" style="font-size:0.65rem;"></button>
            </div>
            <p class="small text-secondary mb-2 mt-1">${deferredEvent ? 'Add Grovia to your home screen for faster access and instant alerts.' : 'Tap Share <i class="bi bi-box-arrow-up"></i> then "Add to Home Screen" to install.'}</p>
            ${deferredEvent ? '<div class="d-flex gap-2"><button type="button" class="btn btn-sm btn-primary" id="pwaInstallActionBtn">Install App</button><button type="button" class="btn btn-sm btn-light" id="pwaInstallLaterBtn">Not now</button></div>' : ''}
          </div>
        </div>
      `;
      document.body.appendChild(card);

      const dismiss = () => {
        localStorage.setItem('babagang_pwa_prompt_dismissed', '1');
        card.remove();
      };
      card.querySelector('#pwaInstallCloseBtn')?.addEventListener('click', dismiss);
      card.querySelector('#pwaInstallLaterBtn')?.addEventListener('click', dismiss);
      card.querySelector('#pwaInstallActionBtn')?.addEventListener('click', async () => {
        if (!window.__pwaInstallPrompt) return;
        try {
          await window.__pwaInstallPrompt.prompt();
          await window.__pwaInstallPrompt.userChoice;
        } catch { }
        window.__pwaInstallPrompt = null;
        dismiss();
      });
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      window.__pwaInstallPrompt = e;
      setTimeout(() => showInstallPopup(e), 2500);
    });

    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent || '');
    if (isIos && !isStandalone && !isDismissed()) {
      setTimeout(() => showInstallPopup(null), 3000);
    }
  }

  function wireInstantNavigation() {
    const SNAPSHOT_TTL_MS = 90000;
    const loadedCssPaths = new Set(
      Array.from(document.querySelectorAll('link[rel="stylesheet"][href]'))
        .map((l) => { try { return new URL(l.href, location.origin).pathname; } catch { return ''; } })
        .filter(Boolean)
    );
    const loadedScriptPaths = new Set(
      Array.from(document.querySelectorAll('script[src]'))
        .map((s) => { try { return new URL(s.src, location.origin).pathname; } catch { return ''; } })
        .filter(Boolean)
    );
    const warmedAt = new Map();
    const pendingPrefetches = new Map();
    let activeNavController = null;
    let softNavAbort = new AbortController();
    let inFlightPrefetch = 0;

    function getCacheKey(href) {
      const u = new URL(href, window.location.origin);
      return `${u.pathname}${u.search}`;
    }

    function saveSnapshot(href, html) {
      if (!html || !html.includes('<main')) return;
      const key = getCacheKey(href);
      const entry = { html, fetchedAt: Date.now() };
      softPageCache.set(key, entry);
      if (softPageCache.size > 20) {
        const oldest = softPageCache.keys().next().value;
        softPageCache.delete(oldest);
      }
      try {
        const storedKeys = [];
        for (let i = 0; i < sessionStorage.length; i += 1) {
          const k = sessionStorage.key(i);
          if (k && k.startsWith('bg_pjax_v1:')) storedKeys.push(k);
        }
        if (storedKeys.length >= 12) {
          storedKeys.slice(0, storedKeys.length - 10).forEach((k) => sessionStorage.removeItem(k));
        }
        sessionStorage.setItem(SOFT_CACHE_PREFIX + key, JSON.stringify(entry));
      } catch { }
    }

    function getSnapshot(href) {
      const key = getCacheKey(href);
      const mem = softPageCache.get(key);
      if (mem && Date.now() - mem.fetchedAt < SNAPSHOT_TTL_MS) return mem;
      try {
        const raw = sessionStorage.getItem(SOFT_CACHE_PREFIX + key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.html && Date.now() - parsed.fetchedAt < SNAPSHOT_TTL_MS) {
            softPageCache.set(key, parsed);
            return parsed;
          }
          sessionStorage.removeItem(SOFT_CACHE_PREFIX + key);
        }
      } catch { }
      return null;
    }

    function isSoftNavEligible(url) {
      const p = url.pathname;
      if (
        p.startsWith('/auth/')
        || p.startsWith('/api/')
        || p.startsWith('/admin')
        || p.startsWith('/sign-')
        || p.startsWith('/upload')
        || p.startsWith('/media/')
        || p.startsWith('/lang/')
        || p.startsWith('/messaging')
        || p === '/settings'
        || p === '/ads'
        || p === '/create-page'
        || p === '/landing'
        || p === '/app-download'
        || p === '/offline'
      ) {
        return false;
      }
      return true;
    }

    function isPrefetchableAnchor(a) {
      if (!a || !a.href) return null;
      if (a.hasAttribute('download') || a.getAttribute('target') === '_blank') return null;
      const bsToggle = a.getAttribute('data-bs-toggle');
      if (bsToggle && bsToggle !== 'pill') return null;
      if (a.hasAttribute('data-glightbox') || a.hasAttribute('data-no-prerender')) return null;
      const rawHref = a.getAttribute('href') || '';
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) return null;
      let url;
      try {
        url = new URL(a.href, window.location.origin);
      } catch {
        return null;
      }
      if (url.origin !== window.location.origin) return null;
      const p = url.pathname;
      if (
        p.startsWith('/auth/')
        || p.startsWith('/api/')
        || p.startsWith('/admin')
        || p.startsWith('/sign-')
        || p.startsWith('/upload')
        || p.startsWith('/media/')
        || p.startsWith('/lang/')
      ) {
        return null;
      }
      if (url.pathname === window.location.pathname && url.search === window.location.search) return null;
      return url.href;
    }

    function prefetchUrl(href) {
      const conn = navigator.connection;
      if (conn && (conn.saveData || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g')) return;
      const last = warmedAt.get(href) || 0;
      if (Date.now() - last < 15000 || inFlightPrefetch >= 2) return;
      const urlObj = new URL(href, window.location.origin);
      warmedAt.set(href, Date.now());
      if (warmedAt.size > 60) warmedAt.clear();

      if (isSoftNavEligible(urlObj)) {
        if (getSnapshot(href) || pendingPrefetches.has(href)) return;
        inFlightPrefetch += 1;
        const p = fetch(href, { credentials: 'same-origin', priority: 'low' })
          .then(async (res) => {
            if (!res.ok || res.redirected) return '';
            const ct = (res.headers.get('content-type') || '').toLowerCase();
            if (!ct.includes('text/html')) return '';
            const html = await res.text();
            saveSnapshot(href, html);
            return html;
          })
          .catch(() => '')
          .finally(() => {
            inFlightPrefetch = Math.max(0, inFlightPrefetch - 1);
            pendingPrefetches.delete(href);
          });
        pendingPrefetches.set(href, p);
        return;
      }

      inFlightPrefetch += 1;
      fetch(href, {
        credentials: 'same-origin',
        priority: 'low',
        headers: { 'X-Babagang-Prefetch': '1' },
      }).catch(() => {}).finally(() => {
        inFlightPrefetch = Math.max(0, inFlightPrefetch - 1);
      });
    }

    function loadCssOnce(doc) {
      const tasks = [];
      doc.querySelectorAll('head link[rel="stylesheet"][href]').forEach((linkEl) => {
        let p = '';
        try { p = new URL(linkEl.getAttribute('href'), location.origin).pathname; } catch { return; }
        if (!p || loadedCssPaths.has(p)) return;
        loadedCssPaths.add(p);
        tasks.push(new Promise((resolve) => {
          const clone = document.createElement('link');
          clone.rel = 'stylesheet';
          clone.type = 'text/css';
          clone.href = linkEl.getAttribute('href');
          clone.onload = resolve;
          clone.onerror = resolve;
          setTimeout(resolve, 1200);
          document.head.appendChild(clone);
        }));
      });
      return Promise.all(tasks);
    }

    function loadScriptsOnce(doc) {
      const skip = new Set(['/js/functions.js', '/js/app-client.js', '/js/zuck-stories.js']);
      const tasks = [];
      doc.querySelectorAll('script[src]').forEach((s) => {
        const rawSrc = s.getAttribute('src') || '';
        let u;
        try { u = new URL(rawSrc, location.origin); } catch { return; }
        if (u.origin !== location.origin) return;
        if (skip.has(u.pathname) || loadedScriptPaths.has(u.pathname)) return;
        loadedScriptPaths.add(u.pathname);
        tasks.push(new Promise((resolve) => {
          const el = document.createElement('script');
          el.src = rawSrc;
          el.async = false;
          el.onload = resolve;
          el.onerror = resolve;
          setTimeout(resolve, 2500);
          document.body.appendChild(el);
        }));
      });
      return Promise.all(tasks);
    }

    function runInlineScriptsScoped(doc, signal) {
      const inlineBlocks = [];
      (doc.body || doc).querySelectorAll('script:not([src])').forEach((s) => {
        const txt = (s.textContent || '').trim();
        if (!txt) return;
        if (txt.includes('window.__PUSHER_CONFIG__') || txt.includes('window.__I18N__') || s.type === 'speculationrules') return;
        inlineBlocks.push(txt);
      });
      if (!inlineBlocks.length) return;

      const domReadyQueue = [];
      const origDocAdd = Document.prototype.addEventListener;
      const origWinAdd = Window.prototype.addEventListener;
      const wrapOpts = (opts) => {
        if (!opts) return { signal };
        if (typeof opts === 'boolean') return { capture: opts, signal };
        return { ...opts, signal };
      };
      Document.prototype.addEventListener = function (type, listener, opts) {
        if (type === 'DOMContentLoaded' && typeof listener === 'function') {
          domReadyQueue.push(listener);
          return undefined;
        }
        return origDocAdd.call(this, type, listener, wrapOpts(opts));
      };
      Window.prototype.addEventListener = function (type, listener, opts) {
        return origWinAdd.call(this, type, listener, wrapOpts(opts));
      };

      try {
        for (const code of inlineBlocks) {
          const sEl = document.createElement('script');
          sEl.textContent = `(function(){\n${code}\n})();`;
          document.body.appendChild(sEl);
          sEl.remove();
        }
        for (const fn of domReadyQueue) {
          try { fn(); } catch { }
        }
      } finally {
        Document.prototype.addEventListener = origDocAdd;
        Window.prototype.addEventListener = origWinAdd;
      }
    }

    function closeTransientUiOverlays() {
      document.querySelectorAll('.modal.show').forEach((m) => {
        if (m.id === 'modalActiveCall' || m.id === 'modalIncomingCall') return;
        try { bootstrap.Modal.getInstance(m)?.hide(); } catch { }
      });
      document.querySelectorAll('.offcanvas.show').forEach((oc) => {
        try { bootstrap.Offcanvas.getInstance(oc)?.hide(); } catch { }
      });
      document.querySelectorAll('.modal-backdrop, .offcanvas-backdrop').forEach((el) => el.remove());
      document.body.classList.remove('modal-open', 'sidebar-start-enabled', 'sidebar-end-enabled');
      document.body.style.removeProperty('overflow');
      document.body.style.removeProperty('padding-right');
    }

    function syncHeaderNotifications(doc) {
      const srcBlink = doc.getElementById('navNotifBlink');
      const dstBlink = document.getElementById('navNotifBlink');
      if (srcBlink && dstBlink) dstBlink.className = srcBlink.className;

      const srcBadge = doc.getElementById('navNotifCountBadge');
      const dstBadge = document.getElementById('navNotifCountBadge');
      if (srcBadge && dstBadge) dstBadge.textContent = srcBadge.textContent;

      const srcList = doc.getElementById('navNotifList');
      const dstList = document.getElementById('navNotifList');
      if (srcList && dstList) dstList.innerHTML = srcList.innerHTML;
    }

    function syncPageModalsAndWidgets(doc) {
      const keepIds = new Set(['modalActiveCall', 'modalIncomingCall', 'appGlobalToastContainer', 'pwaInstallPopupCard', 'zuck-modal']);
      const curMain = document.querySelector('main');
      if (!curMain) return;
      let cursor = curMain.nextElementSibling;
      while (cursor) {
        const next = cursor.nextElementSibling;
        const hasCallModal = cursor.querySelector && (cursor.querySelector('#modalActiveCall') || cursor.querySelector('#chatToast'));
        if (
          cursor.tagName !== 'SCRIPT'
          && !keepIds.has(cursor.id)
          && !cursor.classList.contains('babagang-nav-progress')
          && !hasCallModal
        ) {
          cursor.remove();
        }
        cursor = next;
      }

      const newMain = doc.querySelector('main');
      if (!newMain) return;
      let insertAfter = document.querySelector('main');
      let node = newMain.nextElementSibling;
      while (node) {
        const nextNode = node.nextElementSibling;
        const nodeHasCall = node.querySelector && (node.querySelector('#modalActiveCall') || node.querySelector('#chatToast'));
        if (node.tagName !== 'SCRIPT' && !keepIds.has(node.id) && !nodeHasCall) {
          const imported = document.importNode(node, true);
          insertAfter.insertAdjacentElement('afterend', imported);
          insertAfter = imported;
        }
        node = nextNode;
      }
    }

    function reinitPluginsAndApp(doc) {
      if (typeof Dropzone !== 'undefined' && Array.isArray(Dropzone.instances)) {
        Dropzone.instances.slice().forEach((inst) => {
          try { inst.destroy(); } catch { }
        });
        Dropzone.instances = [];
      }
      if (typeof window.e === 'object' && window.e) {
        ['tinySlider', 'toolTipFunc', 'popOverFunc', 'videoPlyr', 'lightBox', 'choicesSelect', 'autoResize', 'DropZone', 'flatPicker', 'avatarImg', 'customScrollbar', 'toasts']
          .forEach((fn) => {
            try { if (typeof window.e[fn] === 'function') window.e[fn](); } catch { }
          });
      }
      wireDropzones();
      wireStoryModalUx();
      hydrateMissingVideoPosters(document);
      wireInfiniteFeedScroll();
      wireEventTimePickers();
      wireGeoPickerBoxes();
      wireDualEventMaps();
      observeSponsoredCards();

      if (document.getElementById('stories')) {
        if (typeof window.mountSocialStories === 'function') {
          window.mountSocialStories();
        } else if (doc.querySelector('script[src="/js/zuck-stories.js"]')) {
          const zs = document.createElement('script');
          zs.src = '/js/zuck-stories.js';
          zs.onload = () => { if (typeof window.mountSocialStories === 'function') window.mountSocialStories(); };
          document.body.appendChild(zs);
        }
      }
    }

    function tryHotUpdateFeedFromFresh(freshDoc) {
      const freshFeed = freshDoc.querySelector('#feedPostsContainer, #profileFeedContainer');
      const liveFeed = document.querySelector('#feedPostsContainer, #profileFeedContainer');
      if (!freshFeed || !liveFeed) return;

      const freshCards = Array.from(freshFeed.querySelectorAll(':scope > .js-post-card[data-post-id]'));
      const liveIds = new Set(Array.from(liveFeed.querySelectorAll('.js-post-card[data-post-id]')).map((el) => el.dataset.postId));
      const newOnes = freshCards.filter((el) => el.dataset.postId && !liveIds.has(el.dataset.postId));
      if (!newOnes.length) return;

      if (window.scrollY < 160) {
        newOnes.reverse().forEach((el) => {
          const clone = document.importNode(el, true);
          liveFeed.prepend(clone);
        });
        hydrateMissingVideoPosters(liveFeed);
        if (typeof GLightbox !== 'undefined') { try { GLightbox({ selector: '*[data-glightbox]' }); } catch { } }
      } else if (!document.getElementById('babagangNewPostsBanner')) {
        const pillWrap = document.createElement('div');
        pillWrap.id = 'babagangNewPostsBanner';
        pillWrap.className = 'babagang-feed-new-pill d-flex justify-content-center mb-2';
        pillWrap.innerHTML = '<button type="button" class="btn btn-sm btn-primary rounded-pill shadow px-3"><i class="bi bi-arrow-up-circle me-1"></i>New posts available</button>';
        pillWrap.querySelector('button')?.addEventListener('click', () => {
          pillWrap.remove();
          newOnes.reverse().forEach((el) => {
            const curIds = new Set(Array.from(liveFeed.querySelectorAll('.js-post-card[data-post-id]')).map((n) => n.dataset.postId));
            if (!curIds.has(el.dataset.postId)) liveFeed.prepend(document.importNode(el, true));
          });
          hydrateMissingVideoPosters(liveFeed);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        });
        liveFeed.parentElement?.insertBefore(pillWrap, liveFeed);
      }
    }

    async function applySoftDocument(doc, targetHref, { pushState = true, restoreScrollY = null } = {}) {
      closeTransientUiOverlays();
      softNavAbort.abort();
      softNavAbort = new AbortController();

      const freshCsrf = doc.querySelector('meta[name="csrf-token"]')?.getAttribute('content');
      if (freshCsrf) {
        csrfToken = freshCsrf;
        document.querySelector('meta[name="csrf-token"]')?.setAttribute('content', freshCsrf);
      }
      if (doc.title) document.title = doc.title;

      await loadCssOnce(doc);

      const newMain = doc.querySelector('main');
      const curMain = document.querySelector('main');
      if (!newMain || !curMain) {
        window.location.href = targetHref;
        return;
      }

      const swapDom = () => {
        curMain.replaceWith(document.importNode(newMain, true));
        syncPageModalsAndWidgets(doc);
        syncHeaderNotifications(doc);
        if (pushState) {
          try { history.pushState({ babagangSoft: true, y: 0 }, '', targetHref); } catch { }
        }
        if (typeof restoreScrollY === 'number') {
          window.scrollTo(0, restoreScrollY);
        } else {
          const u = new URL(targetHref, location.origin);
          if (u.hash && document.querySelector(u.hash)) {
            document.querySelector(u.hash).scrollIntoView({ behavior: 'auto' });
          } else {
            window.scrollTo(0, 0);
          }
        }
      };

      if (typeof document.startViewTransition === 'function' && !document.hidden) {
        try {
          await document.startViewTransition(swapDom).finished;
        } catch {
          swapDom();
        }
      } else {
        swapDom();
      }

      await loadScriptsOnce(doc);
      reinitPluginsAndApp(doc);
      runInlineScriptsScoped(doc, softNavAbort.signal);
    }

    function showNavProgress() {
      let bar = document.querySelector('.babagang-nav-progress');
      if (!bar) {
        bar = document.createElement('div');
        bar.className = 'babagang-nav-progress is-active';
        document.body.appendChild(bar);
      }
      bar.style.width = '32%';
      requestAnimationFrame(() => { bar.style.width = '72%'; });
      return bar;
    }

    function finishNavProgress(bar) {
      if (!bar) return;
      bar.style.width = '100%';
      setTimeout(() => { bar.remove(); }, 220);
    }

    async function navigateSoft(targetHref, opts = {}) {
      if (activeNavController) activeNavController.abort();
      activeNavController = new AbortController();
      const { signal } = activeNavController;

      if (opts.pushState !== false) {
        try {
          history.replaceState({ ...(history.state || {}), y: window.scrollY }, '', window.location.href);
        } catch { }
      }

      const cached = getSnapshot(targetHref);
      if (cached) {
        const parser = new DOMParser();
        const cachedDoc = parser.parseFromString(cached.html, 'text/html');
        await applySoftDocument(cachedDoc, targetHref, opts);

        const conn = navigator.connection;
        const isConstrained = Boolean(conn && (conn.saveData || conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g'));
        const ageMs = Date.now() - (cached.fetchedAt || 0);
        if (!isConstrained && ageMs > 20000) {
          // Silent Stale-While-Revalidate fetch in background for fresh posts & statuses
          fetch(targetHref, { credentials: 'same-origin', cache: 'no-store', signal })
            .then(async (res) => {
              if (!res.ok || res.redirected) return;
              const ct = (res.headers.get('content-type') || '').toLowerCase();
              if (!ct.includes('text/html')) return;
              const freshHtml = await res.text();
              saveSnapshot(targetHref, freshHtml);
              if (window.location.href !== targetHref) return;
              const freshDoc = new DOMParser().parseFromString(freshHtml, 'text/html');
              syncHeaderNotifications(freshDoc);
              const liveFeed = document.querySelector('#feedPostsContainer, #profileFeedContainer');
              if (liveFeed) {
                tryHotUpdateFeedFromFresh(freshDoc);
                if (typeof window.reloadSocialStories === 'function' && document.getElementById('stories')) {
                  window.reloadSocialStories();
                }
              }
            })
            .catch(() => {});
        }
        return;
      }

      const bar = showNavProgress();
      try {
        let html = '';
        let finalHref = targetHref;
        if (pendingPrefetches.has(targetHref)) {
          html = await pendingPrefetches.get(targetHref);
        }
        if (!html) {
          const res = await fetch(targetHref, { credentials: 'same-origin', signal });
          if (res.redirected) {
            const redirUrl = new URL(res.url, window.location.origin);
            if (redirUrl.origin !== window.location.origin || !isSoftNavEligible(redirUrl)) {
              finishNavProgress(bar);
              window.location.href = res.url;
              return;
            }
            finalHref = res.url;
          }
          const ct = (res.headers.get('content-type') || '').toLowerCase();
          if (!res.ok || !ct.includes('text/html')) {
            finishNavProgress(bar);
            window.location.href = finalHref;
            return;
          }
          html = await res.text();
        }
        saveSnapshot(finalHref, html);
        const doc = new DOMParser().parseFromString(html, 'text/html');
        await applySoftDocument(doc, finalHref, opts);
        finishNavProgress(bar);
      } catch (err) {
        finishNavProgress(bar);
        if (err && err.name === 'AbortError') return;
        if (!navigator.onLine) {
          showToast('No internet connection. Check your network and try again.', 'warning');
          return;
        }
        window.location.href = targetHref;
      }
    }

    // Seed initial snapshot for instant back-navigation to landing route
    try {
      if (isSoftNavEligible(new URL(window.location.href))) {
        saveSnapshot(window.location.href, document.documentElement.outerHTML);
      }
    } catch { }

    // Intent-only prefetch on link press (zero wasteful idle/scroll background downloads)
    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const a = e.target?.closest?.('a[href]');
      const href = isPrefetchableAnchor(a);
      if (href) prefetchUrl(href);
    }, { passive: true, capture: true });

    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      const a = e.target?.closest?.('a[href]');
      const href = isPrefetchableAnchor(a);
      if (!href) return;
      const urlObj = new URL(href, window.location.origin);
      if (isSoftNavEligible(urlObj)) {
        e.preventDefault();
        navigateSoft(href, { pushState: true });
        return;
      }
      showNavProgress();
    });

    window.addEventListener('popstate', (e) => {
      const urlObj = new URL(window.location.href);
      if (!isSoftNavEligible(urlObj)) {
        window.location.reload();
        return;
      }
      const restoreY = typeof e.state?.y === 'number' ? e.state.y : 0;
      navigateSoft(window.location.href, { pushState: false, restoreScrollY: restoreY });
    });

    document.addEventListener('submit', () => {
      clearPrefetchCache();
    }, true);

    window.addEventListener('pageshow', () => {
      document.querySelectorAll('.babagang-nav-progress').forEach((el) => el.remove());
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    wirePwaRegistration();
    wireInstantNavigation();
    wireDropzones();
    wireStoryModalUx();
    hydrateMissingVideoPosters();
    wireFloatingChatControls();
    wireInfiniteFeedScroll();
    wireEventTimePickers();
    wireGeoPickerBoxes();
    wireDualEventMaps();
    wireTouchKeyboardSafety();
    wireSponsoredTracking();
    wireHorizontalMouseScroll();
    syncBrowserTimeZoneCookie();
    runSilentLocationSync();
    initRealtime();
  });
})();
