'use strict';

const fs = require('fs');
const path = require('path');
const ejs = require('ejs');
const { hasMinRole } = require('../config/permissions');
const { SNGINE_LANGUAGES, resolveLanguageMeta, getDictionary } = require('../config/i18n');
const { SystemCatalog, User, Gift, Merit, StaticPage, AdCampaign, Connection, Notification } = require('../models');
const { getStickers, getStickersSync } = require('../services/stickerService');
const { getPaystackSettings } = require('../services/paystackService');
const { resolveUserBadges, getCachedCoreData, computeProfileCompletion } = require('../services/sngineCoreService');

const VALID_LANDINGS = ['nova', 'default', 'aurora', 'caelus', 'liquid', 'minimal', 'orbit', 'retro', 'studio', 'summit', 'terminal', 'vega'];

const DEFAULT_SOCIAL_LINKS = [
    { link_id: 'facebook', title: 'Facebook', icon: 'facebook', image: '', image_url: '', is_default: '1', enabled: true, link_order: 1 },
    { link_id: 'x', title: 'X', icon: 'x', image: '', image_url: '', is_default: '1', enabled: true, link_order: 2 },
    { link_id: 'youtube', title: 'YouTube', icon: 'youtube', image: '', image_url: '', is_default: '1', enabled: true, link_order: 3 },
    { link_id: 'instagram', title: 'Instagram', icon: 'instagram', image: '', image_url: '', is_default: '1', enabled: true, link_order: 4 },
    { link_id: 'linkedin', title: 'LinkedIn', icon: 'linkedin', image: '', image_url: '', is_default: '1', enabled: true, link_order: 5 },
    { link_id: 'tiktok', title: 'TikTok', icon: 'tiktok', image: '', image_url: '', is_default: '1', enabled: true, link_order: 6 },
    { link_id: 'threads', title: 'Threads', icon: 'threads', image: '', image_url: '', is_default: '1', enabled: true, link_order: 7 },
    { link_id: 'twitch', title: 'Twitch', icon: 'twitch', image: '', image_url: '', is_default: '1', enabled: true, link_order: 8 },
    { link_id: 'discord', title: 'Discord', icon: 'discord', image: '', image_url: '', is_default: '1', enabled: true, link_order: 9 },
    { link_id: 'github', title: 'GitHub', icon: 'github', image: '', image_url: '', is_default: '1', enabled: true, link_order: 10 },
    { link_id: 'vk', title: 'VKontakte', icon: 'vk', image: '', image_url: '', is_default: '1', enabled: false, link_order: 11 },
    { link_id: 'wordpress', title: 'WordPress', icon: 'wordpress', image: '', image_url: '', is_default: '1', enabled: false, link_order: 12 },
];

function resolveSocialLinksConfig(sng = {}) {
    const customList = Array.isArray(sng?.social_links_config) && sng.social_links_config.length > 0
        ? sng.social_links_config
        : DEFAULT_SOCIAL_LINKS;
    const allMap = {};
    const enabledMap = {};
    const sorted = [...customList].sort((a, b) => (Number(a.link_order) || 0) - (Number(b.link_order) || 0));
    for (const item of sorted) {
        if (!item || !item.link_id) continue;
        const id = String(item.link_id).trim();
        const normalized = {
            link_id: id,
            title: String(item.title || id),
            icon: item.icon || '',
            image: item.image || '',
            image_url: item.image_url || item.image || '',
            is_default: !(item.is_default === '0' || item.is_default === false || item.is_default === 0),
            enabled: item.enabled !== false && item.enabled !== '0',
            link_order: Number(item.link_order) || 1,
        };
        allMap[id] = normalized;
        if (normalized.enabled) {
            enabledMap[id] = normalized;
        }
    }
    return { social_links: allMap, social_links_enabled: enabledMap };
}

function extractSocialLinksValues(rawLinks, sng = {}) {
    const src = (rawLinks && typeof rawLinks === 'object') ? rawLinks : {};
    const { social_links } = resolveSocialLinksConfig(sng);
    const out = {};
    for (const id of Object.keys(social_links)) {
        let val = src[id];
        if (!val && id === 'x' && src.twitter) val = src.twitter;
        if (!val && id === 'twitter' && src.x) val = src.x;
        if (!val && id === 'vk' && src.vkontakte) val = src.vkontakte;
        out[id] = typeof val === 'string' ? val.trim() : '';
    }
    for (const [k, v] of Object.entries(src)) {
        if (typeof v === 'string' && v.trim() && !(k in out)) {
            out[k] = v.trim();
        }
    }
    return out;
}

function formatEntitySocialLinks(rawLinks, sng = {}) {
    const values = extractSocialLinksValues(rawLinks, sng);
    const { social_links_enabled } = resolveSocialLinksConfig(sng);
    const list = [];
    for (const [id, meta] of Object.entries(social_links_enabled)) {
        const url = values[id];
        if (url) {
            list.push({ ...meta, url });
        }
    }
    return list.length > 0 ? list : null;
}
let cachedStaticPages = null;
let cachedStaticPagesAt = 0;

async function getFooterStaticPages() {
    if (cachedStaticPages && (Date.now() - cachedStaticPagesAt) < 60000) {
        return cachedStaticPages;
    }
    try {
        const docs = await StaticPage.find({ itemType: 'static_page' }).sort({ order: 1, title: 1 }).lean();
        if (docs && docs.length) {
            cachedStaticPages = docs.map((p) => ({
                page_id: String(p._id),
                page_url: p.url,
                url: `/static/${p.url}`,
                page_title: p.title,
                page_in_footer: p.inFooter !== false,
            }));
            cachedStaticPagesAt = Date.now();
            return cachedStaticPages;
        }
    } catch {}
    return [
        { page_url: 'about', url: '/static/about', page_title: 'About', page_in_footer: true },
        { page_url: 'terms', url: '/static/terms', page_title: 'Terms', page_in_footer: true },
        { page_url: 'privacy', url: '/static/privacy', page_title: 'Privacy', page_in_footer: true },
        { page_url: 'cookies', url: '/static/cookies', page_title: 'Cookies', page_in_footer: true },
    ];
}

let cachedLanguages = null;
let cachedLanguagesAt = 0;

function invalidateLanguageCache() {
    cachedLanguages = null;
    cachedLanguagesAt = 0;
}

async function getEnabledLanguages() {
    if (cachedLanguages && (Date.now() - cachedLanguagesAt) < 60000) {
        return cachedLanguages;
    }
    try {
        const rows = await SystemCatalog.find({ catalogType: 'language', enabled: { $ne: false } }).sort({ order: 1 }).lean();
        if (rows && rows.length > 0) {
            cachedLanguages = rows.map((l) => {
                const fallback = resolveLanguageMeta(l.code);
                return {
                    language_id: String(l._id),
                    code: l.code || fallback.code,
                    short: fallback.short,
                    google: fallback.google,
                    title: l.name || fallback.title,
                    dir: (l.dir || fallback.dir || 'LTR').toUpperCase(),
                    flag: l.image || fallback.flag,
                    default: Boolean(l.isDefault),
                };
            });
            cachedLanguagesAt = Date.now();
            return cachedLanguages;
        }
    } catch {
        // DB not ready yet
    }
    return SNGINE_LANGUAGES;
}

const PROJECT_ROOT = path.resolve(__dirname, '..');
const NOVA_VIEWS_DIR = path.join(PROJECT_ROOT, 'views', 'nova');
const NOVA_PUBLIC_DIR = path.join(PROJECT_ROOT, 'public', 'nova');
const COMPILED_CACHE = new Map();
const ICON_SVG_CACHE = new Map();
let viteManifestCache = null;

function getViteManifest() {
    if (viteManifestCache) return viteManifestCache;
    try {
        const p = path.join(NOVA_PUBLIC_DIR, 'dist', '.vite', 'manifest.json');
        viteManifestCache = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {
        viteManifestCache = {};
    }
    return viteManifestCache;
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function htmlEntityDecode(str) {
    return String(str ?? '')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&');
}

function stripTags(str) {
    return String(str ?? '').replace(/<[^>]*>/g, '');
}

function nl2br(str) {
    return String(str ?? '').replace(/\r?\n/g, '<br>');
}

function numberFormat(num, decimals = 0, decPoint = '.', thousandsSep = ',') {
    const n = Number(num);
    if (!Number.isFinite(n)) return '0';
    const fixed = n.toFixed(Math.max(0, Number(decimals) || 0));
    const [intPart, decPart] = fixed.split('.');
    const withSep = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, thousandsSep);
    return decPart !== undefined ? `${withSep}${decPoint}${decPart}` : withSep;
}

function abbreviateCount(num) {
    const n = Number(num) || 0;
    if (n >= 1e9) return `${(n / 1e9).toFixed(1).replace(/\.0$/, '')}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
    if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, '')}K`;
    return String(n);
}

function truncateStr(str, len = 80, etc = '...') {
    const s = String(str ?? '');
    const n = Number(len) || 80;
    if (s.length <= n) return s;
    return s.slice(0, Math.max(0, n - etc.length)) + etc;
}

function formatDatePhp(val, fmt = '%Y-%m-%d') {
    const d = val instanceof Date ? val : (typeof val === 'number' ? new Date(val < 1e12 ? val * 1000 : val) : new Date(val || Date.now()));
    if (Number.isNaN(d.getTime())) return String(val ?? '');
    const pad = (x) => String(x).padStart(2, '0');
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const fullMonths = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const fullDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const s = String(fmt || '%Y-%m-%d');
    return s
        .replace(/%Y/g, String(d.getFullYear()))
        .replace(/%y/g, String(d.getFullYear()).slice(-2))
        .replace(/%m/g, pad(d.getMonth() + 1))
        .replace(/%b/g, months[d.getMonth()])
        .replace(/%B/g, fullMonths[d.getMonth()])
        .replace(/%a/g, days[d.getDay()])
        .replace(/%A/g, fullDays[d.getDay()])
        .replace(/%d|%e/g, pad(d.getDate()))
        .replace(/%H/g, pad(d.getHours()))
        .replace(/%I/g, pad(d.getHours() % 12 || 12))
        .replace(/%M/g, pad(d.getMinutes()))
        .replace(/%S/g, pad(d.getSeconds()))
        .replace(/%p/g, d.getHours() >= 12 ? 'PM' : 'AM')
        .replace(/Y/g, (m, off) => (s.includes('%') ? m : String(d.getFullYear())))
        .replace(/m/g, (m) => (s.includes('%') ? m : pad(d.getMonth() + 1)))
        .replace(/d/g, (m) => (s.includes('%') ? m : pad(d.getDate())));
}

function sprintf(fmt, ...args) {
    let idx = 0;
    return String(fmt ?? '').replace(/%([0-9.]*)([sdf%])/g, (match, spec, type) => {
        if (type === '%') return '%';
        const v = args[idx++];
        if (type === 'd') return String(parseInt(v, 10) || 0);
        if (type === 'f') {
            const p = spec.startsWith('.') ? parseInt(spec.slice(1), 10) : 2;
            return (Number(v) || 0).toFixed(Number.isFinite(p) ? p : 2);
        }
        return String(v ?? '');
    });
}

function themeAssets(entry = 'app', theme = 'nova') {
    const manifest = getViteManifest();
    const src = entry === 'emojis'
        ? 'includes/assets/js/core/emojis.js'
        : `content/themes/${theme}/src/css/${entry}.css`;
    const item = manifest[src];
    if (!item || !item.file) {
        if (entry === 'app') return '<link rel="stylesheet" href="/content/themes/nova/dist/assets/app-QhYeJuic.css">';
        if (entry === 'admin') return '<link rel="stylesheet" href="/content/themes/nova/dist/assets/admin-KjyQ82_d.css">';
        if (entry === 'heroui') return '<link rel="stylesheet" href="/content/themes/nova/dist/assets/heroui-D-310QVN.css">';
        if (entry === 'emojis') return '<script type="module" src="/content/themes/nova/dist/assets/emojis-DO6epdSi.js"></script>';
        return '';
    }
    const url = `/content/themes/nova/dist/${item.file}`;
    if (url.endsWith('.js')) {
        return `<script type="module" src="${url}"></script>`;
    }
    return `<link rel="stylesheet" href="${url}">`;
}

let iconSeq = 0;
function themeModuleIcon(slug, cls = '', folder = 'modules') {
    const cleanSlug = String(slug || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    const cleanFolder = String(folder || 'modules').toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (!cleanSlug || !cleanFolder) return '';
    const key = `${cleanFolder}:${cleanSlug}`;
    if (!ICON_SVG_CACHE.has(key)) {
        const p = path.join(NOVA_PUBLIC_DIR, 'images', 'svg', cleanFolder, `${cleanSlug}.svg`);
        if (fs.existsSync(p)) {
            const raw = fs.readFileSync(p, 'utf8').replace(/^[\s\S]*?(?=<svg\b)/i, '').trim();
            ICON_SVG_CACHE.set(key, raw);
        } else {
            ICON_SVG_CACHE.set(key, '');
        }
    }
    const raw = ICON_SVG_CACHE.get(key);
    if (!raw) return '';
    iconSeq = (iconSeq + 1) % 1000000;
    const svg = raw.replace(/(\sid="|url\(#|href="#)([^")]+)/g, `$1$2-gi${iconSeq}`);
    const fullCls = `module-icon ${escapeHtml(cls || '')}`.trim();
    return svg.replace(/^<svg\b/, `<svg class="${fullCls}" aria-hidden="true" focusable="false"`);
}

function buildNavigationHelpers(system, user, __) {
    const loggedIn = Boolean(user && user._logged_in);
    const data = (loggedIn && user._data) ? user._data : {};
    const url = system.system_url || '';

    function bottomBarRegistry(all = false) {
        const reg = {
            home: { label: __('Home'), icon: 'icon-[tabler--home]', url: `${url}/`, page: 'index', views: [''], enabled: true },
            add: { label: __('Add'), icon: 'icon-[tabler--plus]', url: '', page: '', views: [], enabled: true },
            menu: { label: __('Menu'), icon: 'icon-[tabler--user-circle]', url: '', page: '', views: [], enabled: true },
            saved: { label: __('Saved'), icon: 'icon-[tabler--bookmark]', url: `${url}/saved`, page: 'index', views: ['saved'], enabled: true },
            messages: { label: __('Messages'), icon: 'icon-[tabler--message-circle]', url: `${url}/messages`, page: 'messages', views: [], enabled: Boolean(loggedIn && system.chat_enabled) },
            scheduled: { label: __('Scheduled'), icon: 'icon-[tabler--calendar-time]', url: `${url}/scheduled`, page: 'index', views: ['scheduled'], enabled: Boolean(data.can_schedule_posts) },
            memories: { label: __('Memories'), icon: 'icon-[tabler--history]', url: `${url}/memories`, page: 'index', views: ['memories'], enabled: Boolean(system.memories_enabled) },
            birthdays: { label: __('Birthdays'), icon: 'icon-[tabler--cake]', url: `${url}/birthdays`, page: 'birthdays', views: [], enabled: Boolean(system.birthdays_enabled) },
            people: { label: __('People'), icon: 'icon-[tabler--users]', url: `${url}/people`, page: 'people', views: [], enabled: true },
            pages: { label: __('Pages'), icon: 'icon-[tabler--flag]', url: `${url}/pages`, page: 'pages', views: [], enabled: Boolean(system.pages_enabled) },
            groups: { label: __('Groups'), icon: 'icon-[tabler--users-group]', url: `${url}/groups`, page: 'groups', views: [], enabled: Boolean(system.groups_enabled) },
            events: { label: __('Events'), icon: 'icon-[tabler--calendar-event]', url: `${url}/events`, page: 'events', views: [], enabled: Boolean(system.events_enabled) },
            reels: { label: __('Reels'), icon: 'icon-[tabler--movie]', url: `${url}/reels`, page: 'reels', views: [], enabled: Boolean(system.reels_enabled) },
            watch: { label: __('Watch'), icon: 'icon-[tabler--player-play]', url: `${url}/watch`, page: 'watch', views: [], enabled: Boolean(system.watch_enabled) },
            live: { label: __('Live'), icon: 'icon-[tabler--broadcast]', url: `${url}/live`, page: 'live', views: [], enabled: Boolean(system.live_enabled) },
            market: { label: __('Market'), icon: 'icon-[tabler--building-store]', url: `${url}/market`, page: 'market', views: [], enabled: Boolean(system.market_enabled) },
            blogs: { label: __('Blogs'), icon: 'icon-[tabler--article]', url: `${url}/blogs`, page: 'blogs', views: [], enabled: Boolean(system.blogs_enabled) },
            funding: { label: __('Funding'), icon: 'icon-[tabler--coin]', url: `${url}/funding`, page: 'funding', views: [], enabled: Boolean(system.funding_enabled) },
            offers: { label: __('Offers'), icon: 'icon-[tabler--discount]', url: `${url}/offers`, page: 'offers', views: [], enabled: Boolean(system.offers_enabled) },
            jobs: { label: __('Jobs'), icon: 'icon-[tabler--briefcase]', url: `${url}/jobs`, page: 'jobs', views: [], enabled: Boolean(system.jobs_enabled) },
            courses: { label: __('Courses'), icon: 'icon-[tabler--school]', url: `${url}/courses`, page: 'courses', views: [], enabled: Boolean(system.courses_enabled) },
            forums: { label: __('Forums'), icon: 'icon-[tabler--messages]', url: `${url}/forums`, page: 'forums', views: [], enabled: Boolean(system.forums_enabled) },
            movies: { label: __('Movies'), icon: 'icon-[tabler--device-tv]', url: `${url}/movies`, page: 'movies', views: [], enabled: Boolean(system.movies_enabled) },
            games: { label: __('Games'), icon: 'icon-[tabler--device-gamepad-2]', url: `${url}/games`, page: 'games', views: [], enabled: Boolean(system.games_enabled) },
            developers: { label: __('Developers'), icon: 'icon-[tabler--code]', url: `${url}/developers`, page: 'developers', views: [], enabled: Boolean(system.developers_apps_enabled || system.developers_share_enabled) },
            merits: { label: __('Merits'), icon: 'icon-[tabler--award]', url: `${url}/merits`, page: 'merits', views: [], enabled: Boolean(system.merits_enabled) },
            dating: { label: __('Dating'), icon: 'icon-[tabler--heart]', url: `${url}/dating`, page: 'dating', views: [], enabled: Boolean(system.dating_enabled && data.can_use_dating) },
            directory: { label: __('Directory'), icon: 'icon-[tabler--list-details]', url: `${url}/directory`, page: 'directory', views: [], enabled: Boolean(system.directory_enabled) },
            wallet: { label: __('Wallet'), icon: 'icon-[tabler--wallet]', url: `${url}/wallet`, page: 'wallet', views: [], enabled: Boolean(system.wallet_enabled) },
            ads: { label: __('Ads Manager'), icon: 'icon-[tabler--speakerphone]', url: `${url}/ads`, page: 'ads', views: [], enabled: Boolean(system.ads_enabled) },
            boosted: { label: __('Boosted'), icon: 'icon-[tabler--rocket]', url: `${url}/boosted/posts`, page: 'index', views: ['boosted_posts', 'boosted_pages', 'boosted_groups', 'boosted_events'], enabled: Boolean(loggedIn) },
        };
        if (all) return reg;
        return reg;
    }

    function bottomBarItems(value, manage = false) {
        const reg = bottomBarRegistry();
        let keys = (Array.isArray(value) ? value : String(value || '').split(','))
            .map((k) => String(k).trim())
            .filter((k) => k && reg[k]);
        if (!keys.length) {
            keys = ['home', (!system.reels_enabled && system.watch_enabled) ? 'watch' : 'reels', 'add', 'people', 'menu'];
        }
        if (!keys.includes('menu')) keys.push('menu');
        const shown = {};
        for (const k of keys.slice(0, 5)) {
            if (manage || reg[k].enabled) shown[k] = reg[k];
        }
        if (!manage) return shown;
        const hidden = {};
        for (const k of Object.keys(reg)) {
            if (!shown[k]) hidden[k] = reg[k];
        }
        return { shown, hidden };
    }

    function sidebarRegistry() {
        const reg = bottomBarRegistry(true);
        delete reg.home;
        delete reg.add;
        delete reg.menu;
        for (const k of Object.keys(reg)) reg[k].module = k;
        reg.saved.module = 'bookmark';
        reg.scheduled.module = 'schedule';
        reg.market.module = 'marketplace';
        reg.market.label = __('Marketplace');
        reg.stories_archive = {
            label: __('Stories'),
            icon: 'icon-[tabler--history-toggle]',
            url: `${url}/stories/archive`,
            page: 'index',
            views: ['stories_archive'],
            enabled: Boolean(loggedIn && system.stories_enabled && system.stories_archive_enabled),
            module: 'stories',
        };
        for (const k of ['saved', 'messages', 'memories', 'birthdays', 'people', 'watch', 'wallet', 'ads']) {
            if (reg[k]) reg[k].enabled = Boolean(loggedIn && reg[k].enabled);
        }
        return reg;
    }

    function sidebarItems(mainVal, moreVal = '', manage = false) {
        const reg = sidebarRegistry();
        const parse = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((s) => s.trim()).filter((k) => k && reg[k]);
        let mainKeys = parse(mainVal);
        let moreKeys = parse(moreVal);
        if (!mainKeys.length && !moreKeys.length) {
            mainKeys = ['messages', 'saved', 'scheduled', 'memories', 'stories_archive', 'people', 'pages', 'groups', 'events', 'jobs', 'courses', 'reels', 'watch', 'live', 'games', 'movies'];
            moreKeys = ['wallet', 'ads', 'boosted', 'blogs', 'market', 'funding', 'offers', 'forums', 'merits', 'birthdays', 'dating', 'developers', 'directory'];
        }
        const items = { main: {}, more: {} };
        for (const k of mainKeys) if (manage || reg[k].enabled) items.main[k] = reg[k];
        for (const k of moreKeys) if ((manage || reg[k].enabled) && !items.main[k]) items.more[k] = reg[k];
        if (manage) {
            items.hidden = {};
            for (const k of Object.keys(reg)) if (!items.main[k] && !items.more[k]) items.hidden[k] = reg[k];
        }
        return items;
    }

    function exploreItems(shownVal, hiddenVal = '', manage = false) {
        const reg = sidebarRegistry();
        delete reg.wallet;
        delete reg.ads;
        delete reg.boosted;
        const colors = {
            saved: ['Revisit posts you saved for later', 'bg-warning/15 text-warning'],
            people: ['Discover members and make new connections', 'bg-primary/10 text-primary'],
            pages: ['Follow brands, creators and communities', 'bg-info/10 text-info'],
            groups: ['Join groups that share your interests', 'bg-success/10 text-success'],
            events: ['Find events and see who is going', 'bg-accent/10 text-accent'],
            jobs: ['Find jobs and hire talent', 'bg-primary/10 text-primary'],
            courses: ['Learn new skills from courses', 'bg-info/10 text-info'],
            market: ['Buy and sell products in the marketplace', 'bg-success/10 text-success'],
            funding: ['Support campaigns and raise funds', 'bg-warning/15 text-warning'],
            forums: ['Join discussions and ask questions', 'bg-success/10 text-success'],
            reels: ['Watch short videos from the community', 'bg-error/10 text-error'],
            watch: ['Watch videos from people and pages', 'bg-error/10 text-error'],
            live: ['Watch live streams from creators', 'bg-error/10 text-error'],
            blogs: ['Read and share articles and insights', 'bg-info/10 text-info'],
            offers: ['Browse the latest deals and offers', 'bg-accent/10 text-accent'],
            merits: ['Recognize members who make a difference', 'bg-warning/15 text-warning'],
            birthdays: ['Celebrate your friends on their special day', 'bg-error/10 text-error'],
            dating: ['Meet new people and find your match', 'bg-error/10 text-error'],
            movies: ['Watch movies and series', 'bg-error/10 text-error'],
            games: ['Play games with friends', 'bg-accent/10 text-accent'],
            developers: ['Build apps with our developer tools', 'bg-primary/10 text-primary'],
            directory: ['Browse users, posts, pages and groups', 'bg-primary/10 text-primary'],
        };
        const shown = {};
        for (const k of Object.keys(reg)) {
            if (manage || reg[k].enabled) {
                shown[k] = {
                    ...reg[k],
                    description: __((colors[k] && colors[k][0]) || ''),
                    color: (colors[k] && colors[k][1]) || 'bg-primary/10 text-primary',
                };
            }
        }
        return manage ? { shown, hidden: {} } : shown;
    }

    function settingsNavItems() {
        return [];
    }

    function photoLayout(layout, count) {
        const presets = {
            classic: {
                2: { container: 'grid h-72 grid-cols-2 gap-0.5 sm:h-96', first: '', tile: '', offset: '', visible: 2, mobile: 0 },
                3: { container: 'grid h-80 grid-cols-3 grid-rows-2 gap-0.5 sm:h-[30rem]', first: 'col-span-2 row-span-2', tile: '', offset: '', visible: 3, mobile: 0 },
                4: { container: 'grid h-96 grid-cols-3 grid-rows-3 gap-0.5 sm:h-[34rem]', first: 'col-span-2 row-span-3', tile: '', offset: '', visible: 4, mobile: 0 },
            },
            columns: {
                2: { container: 'grid grid-cols-2 items-start gap-2 bg-base-100 p-2 sm:gap-4 sm:p-4', first: '', tile: 'aspect-[4/7] rounded-2xl', offset: 'mt-8 sm:mt-12', visible: 2, mobile: 0 },
                3: { container: 'grid grid-cols-3 items-start gap-2 bg-base-100 p-2 sm:gap-4 sm:p-4', first: '', tile: 'aspect-[3/7] rounded-2xl', offset: 'mt-8 sm:mt-12', visible: 3, mobile: 0 },
                4: { container: 'grid grid-cols-3 items-start gap-2 bg-base-100 p-2 sm:grid-cols-4 sm:gap-4 sm:p-4', first: '', tile: 'aspect-[3/8] rounded-2xl', offset: 'mt-8 sm:mt-10', visible: 4, mobile: 3 },
            },
            frame: {
                2: { container: 'grid h-80 grid-cols-1 grid-rows-3 gap-0.5 sm:h-[30rem]', first: 'col-span-full row-span-2', tile: '', offset: '', visible: 2, mobile: 0 },
                3: { container: 'grid h-80 grid-cols-2 grid-rows-3 gap-0.5 sm:h-[30rem]', first: 'col-span-full row-span-2', tile: '', offset: '', visible: 3, mobile: 0 },
                4: { container: 'grid h-80 grid-cols-3 grid-rows-3 gap-0.5 sm:h-[30rem]', first: 'col-span-full row-span-2', tile: '', offset: '', visible: 4, mobile: 0 },
            },
        };
        const n = Number(count) || (Array.isArray(layout) ? layout.length : 0);
        const key = (typeof layout === 'string' && presets[layout]) ? layout : 'classic';
        if (n < 2) return { container: '', first: '', tile: '', offset: '', visible: n, mobile: 0 };
        const bucket = n >= 4 ? 4 : n;
        return presets[key][bucket];
    }

    function userCardDetails(target) {
        if (!target || typeof target !== 'object') return {};
        const workTitle = target.user_work_title || target.headline || '';
        const workPlace = target.user_work_place || '';
        const location = target.user_current_city || target.location || '';
        const school = target.user_edu_school || '';
        const major = target.user_edu_major || '';
        return {
            work: workTitle ? { title: workTitle, place: workPlace } : null,
            location: location || '',
            education: school ? { school, major } : null,
        };
    }

    return {
        bottom_bar_items: bottomBarItems,
        sidebar_items: sidebarItems,
        explore_items: exploreItems,
        settings_nav_items: settingsNavItems,
        photo_layout: photoLayout,
        user_card_details: userCardDetails,
    };
}

function normalizeExtList(raw, fallback) {
    const src = (raw !== undefined && raw !== null && String(raw).trim() !== '') ? String(raw) : fallback;
    const parts = src
        .split(/[,\s]+/)
        .map((e) => e.trim().replace(/^\.+/, '').toLowerCase())
        .filter((e) => /^[a-z0-9]+$/.test(e));
    return parts.length ? [...new Set(parts)].join(', ') : fallback;
}

function toAcceptAttrs(raw, fallback) {
    return normalizeExtList(raw, fallback)
        .split(',')
        .map((e) => `.${e.trim()}`)
        .join(', ');
}

function buildSystemObject(req, cfg = {}, enabledLanguages = null) {
    const sng = (cfg && cfg.sngineOptions && typeof cfg.sngineOptions === 'object') ? cfg.sngineOptions : {};
    const langsList = (Array.isArray(enabledLanguages) && enabledLanguages.length > 0) ? enabledLanguages : SNGINE_LANGUAGES;
    const requestedRaw = req.sngineLangCode
        || (req.cookies && (req.cookies.s_lang || req.cookies.social_lang))
        || (req.user && req.user.preferredLanguage)
        || req.viewerLang
        || 'en_us';
    const langMeta = langsList.find((l) => l.code === requestedRaw)
        || langsList.find((l) => l.short === String(requestedRaw).toLowerCase().slice(0, 2))
        || resolveLanguageMeta(requestedRaw);
    const hasNightCookie = Boolean(req.cookies && (req.cookies.sngine_night_mode !== undefined || req.cookies.grovia_theme !== undefined));
    const isDark = hasNightCookie
        ? (req.cookies.sngine_night_mode === '1' || req.cookies.grovia_theme === 'dark')
        : Boolean(sng.system_theme_night_on || sng.theme_mode_night);
    const currencyCode = req.viewerCurrency || sng.system_currency || 'NGN';
    const currencySymbol = currencyCode === 'USD' ? '$' : '₦';
    const rawProto = req.headers && req.headers['x-forwarded-proto']
        ? String(req.headers['x-forwarded-proto']).split(',')[0].trim()
        : (req.protocol || 'http');
    const rawHost = (req.headers && (req.headers['x-forwarded-host'] || req.headers.host))
        ? String(req.headers['x-forwarded-host'] || req.headers.host).split(',')[0].trim()
        : '';
    const baseUrl = rawHost ? `${rawProto}://${rawHost}` : 'http://localhost:3000';
    const normalizeLandingSlug = (slug) => {
        const s = String(slug || '').trim().toLowerCase();
        if (s === 'default') return 'nova';
        return VALID_LANDINGS.includes(s) ? s : '';
    };
    const reqLanding = normalizeLandingSlug(req.query && typeof req.query.landing === 'string' ? req.query.landing : '');
    const savedLanding = normalizeLandingSlug(sng.landing);
    const rawLanding = reqLanding || savedLanding || 'nova';
    const socialCfg = resolveSocialLinksConfig(sng);
    const isNewsfeedPublic = sng.newsfeed_public !== undefined
        ? Boolean(sng.newsfeed_public)
        : !Boolean(cfg.showLandingPage);
    const defaultClickCost = currencyCode === 'USD' ? 0.05 : 5;
    const defaultViewCost = currencyCode === 'USD' ? 0.01 : 1;
    const resolvedClickCost = Number(sng.ads_cost_click) > 0 ? Number(sng.ads_cost_click) : defaultClickCost;
    const resolvedViewCost = Number(sng.ads_cost_view) > 0 ? Number(sng.ads_cost_view) : defaultViewCost;
    const paystackCfg = getPaystackSettings(cfg);

    return {
        // Core Brand (Grovia Lock)
        system_title: 'Grovia',
        system_description: 'Grovia — Pan-African network for students, professionals, communities, opportunities, and events.',
        system_keywords: 'grovia, social network, africa, students, professionals, jobs, courses, communities, events',
        system_url: baseUrl,
        system_uploads: '',
        system_version: '5.1.0-grovia',
        system_theme_fonts: 'local',
        system_theme_icons: 'svg',
        theme: 'nova',
        theme_mode_night: isDark,
        system_theme_mode_select: true,
        system_logo: 'images/logo.svg',
        system_logo_dark: 'images/logo-dark.svg',
        system_favicon_default: false,
        system_favicon: 'images/favicon.svg',
        system_live: !Boolean(cfg.maintenanceMode),
        system_message: cfg.maintenanceMessage || '',
        system_public: true,
        newsfeed_public: isNewsfeedPublic,
        social_links: socialCfg.social_links,
        social_links_enabled: socialCfg.social_links_enabled,
        newsfeed_source: 'default',
        newsfeed_location_filter_enabled: true,
        stories_design: 'cards',
        friends_enabled: true,
        posts_views_enabled: true,
        post_translation_enabled: true,
        daytime_msg_enabled: true,
        pwa_banner_enabled: true,
        fluid_design: false,
        reactions: {
            like: { reaction: 'like', title: 'Like', color: '#0f6fec', image_url: '/content/themes/nova/images/reactions/like.png' },
            love: { reaction: 'love', title: 'Love', color: '#f25268', image_url: '/content/themes/nova/images/reactions/love.png' },
            haha: { reaction: 'haha', title: 'Haha', color: '#f3b715', image_url: '/content/themes/nova/images/reactions/haha.png' },
            yay: { reaction: 'yay', title: 'Yay', color: '#f3b715', image_url: '/content/themes/nova/images/reactions/yay.png' },
            wow: { reaction: 'wow', title: 'Wow', color: '#f3b715', image_url: '/content/themes/nova/images/reactions/wow.png' },
            sad: { reaction: 'sad', title: 'Sad', color: '#f3b715', image_url: '/content/themes/nova/images/reactions/sad.png' },
            angry: { reaction: 'angry', title: 'Angry', color: '#e74c3c', image_url: '/content/themes/nova/images/reactions/angry.png' },
        },
        reactions_enabled: [
            { reaction: 'like', title: 'Like', color: '#0f6fec', image_url: '/content/themes/nova/images/reactions/like.png' },
            { reaction: 'love', title: 'Love', color: '#f25268', image_url: '/content/themes/nova/images/reactions/love.png' },
            { reaction: 'haha', title: 'Haha', color: '#f3b715', image_url: '/content/themes/nova/images/reactions/haha.png' },
            { reaction: 'yay', title: 'Yay', color: '#f3b715', image_url: '/content/themes/nova/images/reactions/yay.png' },
            { reaction: 'wow', title: 'Wow', color: '#f3b715', image_url: '/content/themes/nova/images/reactions/wow.png' },
            { reaction: 'sad', title: 'Sad', color: '#f3b715', image_url: '/content/themes/nova/images/reactions/sad.png' },
            { reaction: 'angry', title: 'Angry', color: '#e74c3c', image_url: '/content/themes/nova/images/reactions/angry.png' },
        ],
        landing: rawLanding,
        landing_template: `index.landing.${rawLanding}.tpl`,
        landing_preview: Boolean(VALID_LANDINGS.includes(reqLanding)),
        DEBUGGING: false,
        smooth_infinite_scroll: true,
        desktop_infinite_scroll: true,
        mobile_infinite_scroll: true,
        newsfeed_results: 10,
        search_results: 10,
        people_results: 12,
        max_results: 10,
        posts_read_more_lines: 5,
        auto_play_videos: false,
        fluid_videos_enabled: true,
        disable_yt_player: false,
        show_usernames_enabled: false,
        data_heartbeat: 30,
        chat_heartbeat: 15,

        // Language (all 20 Sngine PHP languages + AdminCP language manager)
        language: {
            code: langMeta.code,
            short: langMeta.short,
            title: langMeta.title,
            dir: langMeta.dir || 'LTR',
            flag: langMeta.flag || `/nova/images/flags/${langMeta.code}.png`,
        },
        languages: langsList.map((l) => ({
            code: l.code,
            short: l.short,
            title: l.title,
            dir: l.dir || 'LTR',
            flag: l.flag || `/nova/images/flags/${l.code}.png`,
            default: l.code === langMeta.code,
        })),

        // Currency & Paystack
        system_currency: currencyCode,
        system_currency_symbol: currencySymbol,
        system_currency_dir: 'left',
        system_datetime_format: 'd/m/Y H:i',
        paystack_enabled: Boolean(paystackCfg.enabled && (paystackCfg.publicKey || paystackCfg.hasSecretKey)),
        paystack_key: paystackCfg.publicKey || '',
        invitation_enabled: true,
        invitation_send_method: 'both',
        invitation_user_limit: 0,
        invitation_expire_period: 'month',
        posts_schedule_enabled: true,
        anonymous_mode: true,
        collaborative_posts_enabled: true,
        rich_text_posts_enabled: true,
        activity_posts_enabled: true,
        geolocation_enabled: true,
        geolocation_provider: 'openstreetmap',
        geolocation_key: '',
        gif_enabled: true,
        ai_posts_enabled: true,
        ai_blogs_enabled: true,
        ai_images_enabled: true,
        ai_mode: 'sandbox',
        ai_posts_provider: 'openai',
        ai_blogs_provider: 'openai',
        ai_images_provider: 'openai',
        ai_texts_daily_limit: 0,
        ai_images_daily_limit: 0,
        ai_text_credit_enabled: false,
        ai_image_credit_enabled: false,
        ai_generated_word_cost: 1,
        ai_generated_image_cost: 10,
        photos_enabled: true,
        posts_photos_layout_enabled: true,
        posts_online_status: true,
        adult_mode: true,
        posts_colored_enabled: true,
        voice_notes_posts_enabled: true,
        voice_notes_durtaion: 60,
        voice_notes_encoding: 'mp3',
        videos_enabled: true,
        audio_enabled: true,
        file_enabled: true,
        market_digital_products_enabled: true,
        pages_messages_enabled: true,

        // Feature toggles (all Sngine modules available & admin-toggleable; Dating/Movies/Games off by default unless enabled in AdminCP)
        registration_enabled: cfg.registrationEnabled !== false,
        getting_started: true,
        getting_started_profile_image_required: false,
        getting_started_location_required: false,
        getting_started_work_required: false,
        getting_started_education_required: false,
        location_info_enabled: true,
        work_info_enabled: true,
        education_info_enabled: true,
        biography_info_enabled: true,
        relationship_info_enabled: true,
        website_info_enabled: true,
        genders_disabled: false,
        activation_enabled: false,
        activation_required: false,
        activation_type: 'email',
        users_approval_enabled: false,
        two_factor_enabled: true,
        social_login_enabled: false,
        stories_enabled: true,
        stories_archive_enabled: true,
        stories_highlights_enabled: true,
        stories_music_enabled: true,
        stories_text_enabled: true,
        stories_polls_enabled: true,
        stories_video_max_duration: 30,
        stories_duration: 5,
        reels_enabled: true,
        watch_enabled: true,
        live_enabled: true,
        live_provider: 'webrtc',
        popular_posts_enabled: true,
        discover_posts_enabled: true,
        memories_enabled: true,
        birthdays_enabled: true,
        pages_enabled: true,
        groups_enabled: true,
        events_enabled: true,
        blogs_enabled: true,
        blogs_widget_enabled: true,
        market_enabled: true,
        market_shopping_cart_enabled: true,
        market_money_transfer_enabled: true,
        funding_enabled: true,
        funding_money_transfer_enabled: true,
        offers_enabled: true,
        jobs_enabled: true,
        courses_enabled: true,
        forums_enabled: true,
        merits_enabled: true,
        merits_widgets_balance: true,
        merits_widgets_winners: true,
        merits_widgets_statistics: true,
        movies_enabled: sng.movies_enabled !== undefined ? Boolean(sng.movies_enabled) : true,
        games_enabled: sng.games_enabled !== undefined ? Boolean(sng.games_enabled) : true,
        dating_enabled: sng.dating_enabled !== undefined ? Boolean(sng.dating_enabled) : true,
        directory_enabled: true,
        wallet_enabled: true,
        wallet_transfer_enabled: true,
        wallet_withdrawal_enabled: true,
        ads_enabled: true,
        ads_cost_click: resolvedClickCost,
        ads_cost_view: resolvedViewCost,
        ads_approval_enabled: Boolean(sng.ads_approval_enabled),
        packages_enabled: true,
        packages_ads_free_enabled: false,
        tips_enabled: true,
        paid_posts_enabled: true,
        pro_users_widget_enabled: true,
        pro_page_widget_enabled: true,
        pro_groups_widget_enabled: true,
        pro_events_widget_enabled: true,
        affiliates_enabled: true,
        affiliates_money_transfer_enabled: true,
        points_enabled: true,
        points_per_currency: 100,
        points_money_transfer_enabled: true,
        monetization_enabled: true,
        monetization_money_transfer_enabled: true,
        profile_lock_enabled: true,
        chat_translation_enabled: true,
        system_morning_message: 'Ready to build, learn, and connect across Africa today?',
        system_afternoon_message: 'Keep the momentum going — check out fresh posts, jobs, and games.',
        system_evening_message: 'Unwind with the Grovia community, movies, and evening discussions.',
        system_description_pages: 'Discover and follow brands, campuses, creators, and communities on Grovia.',
        system_description_groups: 'Join vibrant groups around careers, tech, studies, and shared passions.',
        system_description_events: 'Explore upcoming meetups, bootcamps, campus summits, and online webinars.',
        system_description_people: 'Connect with students, creators, mentors, and professionals across Africa.',
        system_description_blogs: 'Read and publish thoughtful articles, guides, and stories.',
        system_description_market: 'Buy and sell campus essentials, tech gear, books, and digital products.',
        system_description_jobs: 'Find internships, graduate roles, remote engineering jobs, and hire talent.',
        system_description_courses: 'Build in-demand skills with practical courses taught by African experts.',
        system_description_funding: 'Support student tuition, research prototypes, and community initiatives.',
        system_description_offers: 'Discover exclusive member discounts, vouchers, and event deals.',
        system_description_forums: 'Ask questions, share code, and join structured community discussions.',
        system_description_live: 'Watch live workshops, founder Q&As, and go live with your followers.',
        system_description_watch: 'Watch curated videos from creators, pages, and communities.',
        system_description_merits: 'Recognize helpful mentors and standout contributors with monthly merits.',
        system_description_dating: 'Meet new people, share interests, and build genuine connections.',
        system_description_developers: 'Build OAuth apps and integrations powered by Grovia Developer APIs.',
        system_description_directory: 'Browse public members, posts, pages, groups, and events.',
        system_description_games: 'Play instant HTML5 arcade, puzzle, and strategy games right inside Grovia.',
        system_description_movies: 'Stream curated independent films, documentaries, and tech showcases.',
        pages_location_filter_enabled: true,
        groups_location_filter_enabled: true,
        events_location_filter_enabled: true,
        newsfeed_location_filter_enabled: true,
        location_finder_enabled: true,
        comments_photos_enabled: true,
        voice_notes_comments_enabled: false,
        chat_photos_enabled: true,
        chat_videos_enabled: true,
        chat_files_enabled: true,
        posts_reviews_enabled: true,
        pages_events_enabled: true,
        save_live_enabled: true,
        live_moderation_enabled: true,
        live_results: 12,
        pages_results: 12,
        groups_results: 12,
        events_results: 12,
        min_results: 5,
        max_results: 12,
        max_results_even: 12,
        dating_min_age: 18,
        dating_max_distance: 500,
        dating_max_photos: 6,
        dating_max_interests: 10,
        dating_worldwide: true,
        dating_priority_message_price: 500,
        system_distance: 'km',
        paid_blogs_enabled: true,
        paid_blogs_cost: 0,
        email_verified_badge_enabled: true,
        support_center_enabled: true,
        developers_apps_enabled: true,
        developers_share_enabled: true,
        trending_hashtags_enabled: true,
        colored_posts_enabled: true,
        polls_enabled: true,
        gifts_enabled: true,
        pokes_enabled: true,
        ai_enabled: true,
        spam_enabled: true,
        chat_enabled: true,
        chat_typing_enabled: true,
        chat_seen_enabled: true,
        chat_max_media: 10,
        audio_call_enabled: true,
        video_call_enabled: true,
        audio_video_provider: 'webrtc',
        socket_enabled: false,
        pusher_enabled: Boolean(resLocalsPusherEnabled(req)),
        pwa_enabled: true,
        pwa_banner_enabled: true,
        pwa_192_icon: 'images/pwa/icon-192.png',
        pwa_512_icon: 'images/pwa/icon-512.png',
        contact_enabled: true,
        cookie_consent_enabled: false,
        age_restriction: false,
        adblock_detector_enabled: false,
        location_finder_enabled: true,
        noty_notifications_enabled: true,
        browser_notifications_enabled: false,
        allow_heif_images: false,
        max_daily_upload_size: 0,
        max_photo_size: 10240,
        max_cover_size: 10240,
        max_avatar_size: 5120,
        max_video_size: 204800,
        max_audio_size: 20480,
        max_file_size: 25600,
        video_extensions: 'mp4, mov, webm, m4v, ogg, mkv, avi, 3gp',
        audio_extensions: 'mp3, wav, ogg, m4a, aac, flac, opus',
        file_extensions: 'pdf, doc, docx, xls, xlsx, ppt, pptx, zip, rar, txt, csv',
        accpeted_video_extensions: '.mp4, .mov, .webm, .m4v, .ogg, .mkv, .avi, .3gp',
        accpeted_audio_extensions: '.mp3, .wav, .ogg, .m4a, .aac, .flac, .opus',
        accpeted_file_extensions: '.pdf, .doc, .docx, .xls, .xlsx, .ppt, .pptx, .zip, .rar, .txt, .csv',
        video_minimum_duration: 0,
        video_maximum_duration: 0,
        reels_minimum_duration: 0,
        reels_maximum_duration: 0,
        chunk_upload_size: 3,
        tinymce_photos_enabled: true,
        cover_crop_enabled: true,
        system_profile_background_enabled: true,
        css_customized: false,
        sidebar: '',
        sidebar_more: '',
        bottom_bar: '',
        explore: '',
        explore_hidden: '',
        // Grovia specific flags surfaced in AdminCP
        allow_unfollow_admin: Boolean(cfg.allowUnfollowAdmin),
        show_landing_page: Boolean(cfg.showLandingPage),
        show_app_download_page: Boolean(cfg.showAppDownloadPage),
        // Merge any admin-saved Sngine system options
        ...sng,
        // Normalize upload size settings & extension lists (syncing frontend accept attrs)
        video_extensions: normalizeExtList(sng.video_extensions, 'mp4, mov, webm, m4v, ogg, mkv, avi, 3gp'),
        audio_extensions: normalizeExtList(sng.audio_extensions, 'mp3, wav, ogg, m4a, aac, flac, opus'),
        file_extensions: normalizeExtList(sng.file_extensions, 'pdf, doc, docx, xls, xlsx, ppt, pptx, zip, rar, txt, csv'),
        accpeted_video_extensions: toAcceptAttrs(sng.video_extensions, 'mp4, mov, webm, m4v, ogg, mkv, avi, 3gp'),
        accpeted_audio_extensions: toAcceptAttrs(sng.audio_extensions, 'mp3, wav, ogg, m4a, aac, flac, opus'),
        accpeted_file_extensions: toAcceptAttrs(sng.file_extensions, 'pdf, doc, docx, xls, xlsx, ppt, pptx, zip, rar, txt, csv'),
        max_daily_upload_size: sng.max_daily_upload_size !== undefined && sng.max_daily_upload_size !== '' ? Number(sng.max_daily_upload_size) || 0 : 0,
        max_photo_size: Number(sng.max_photo_size) || 10240,
        max_cover_size: Number(sng.max_cover_size) || 10240,
        max_avatar_size: Number(sng.max_avatar_size) || 5120,
        max_video_size: Number(sng.max_video_size) || 204800,
        max_audio_size: Number(sng.max_audio_size) || 20480,
        max_file_size: Number(sng.max_file_size) || 25600,
        // Re-assert Grovia Brand Lock & live request origin (never allow accidental Sngine or stale URL overwrite)
        system_url: baseUrl,
        system_title: sng.system_title && !/sngine/i.test(sng.system_title) ? sng.system_title : 'Grovia',
        system_logo: sng.system_logo || 'images/logo.svg',
        system_logo_dark: sng.system_logo_dark || 'images/logo-dark.svg',
        system_favicon: sng.system_favicon || 'images/favicon.svg',
        landing: rawLanding,
        landing_template: `index.landing.${rawLanding}.tpl`,
        newsfeed_public: isNewsfeedPublic,
        social_links: socialCfg.social_links,
        social_links_enabled: socialCfg.social_links_enabled,
        ads_cost_click: resolvedClickCost,
        ads_cost_view: resolvedViewCost,
        packages_ads_free_enabled: false,
    };
}

function resLocalsPusherEnabled(req) {
    try {
        const env = require('../config/env');
        return Boolean(env.flags && env.flags.hasPusher);
    } catch {
        return false;
    }
}

function mapUserToSngine(u, stickers = null, conversations = null, meritsBalance = null, friendRequests = null, friendRequestsSent = null, notifications = null) {
    const stickerList = Array.isArray(stickers) && stickers.length > 0 ? stickers : getStickersSync();
    if (!u) {
        return {
            _logged_in: false,
            _is_admin: false,
            _is_moderator: false,
            _login_as: false,
            _data: {},
            get_stickers: () => stickerList,
            dating_feature_available: () => false,
            connected_accounts: () => [],
        };
    }
    const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Member';
    const isAdmin = hasMinRole(u, 'admin');
    const isModerator = hasMinRole(u, 'moderator');
    const b = resolveUserBadges(u);
    const wp = Array.isArray(u.workplaces) && u.workplaces[0] ? u.workplaces[0] : {};
    const ed = Array.isArray(u.educations) && u.educations[0] ? u.educations[0] : {};
    const avatar = u.avatarUrl || '/images/avatar/placeholder.jpg';
    const cover = u.coverUrl || '';
    const reqList = Array.isArray(friendRequests) ? friendRequests : [];
    const sentList = Array.isArray(friendRequestsSent) ? friendRequestsSent : [];
    const notifList = Array.isArray(notifications) ? notifications : [];
    const unreadNotifs = notifList.filter((n) => !n.seen).length;
    return {
        _logged_in: true,
        _is_admin: isAdmin,
        _is_moderator: isModerator,
        _login_as: Boolean(u._impersonatedBy),
        get_stickers: () => stickerList,
        dating_feature_available: () => true,
        connected_accounts: () => [],
        _data: {
            user_id: String(u._id),
            user_name: u.username,
            user_firstname: u.firstName || '',
            user_lastname: u.lastName || '',
            user_fullname: fullName,
            user_email: u.email || '',
            user_phone: u.phone || (Array.isArray(u.phones) && u.phones[0]) || '',
            user_picture: avatar,
            user_picture_full: avatar,
            user_picture_id: String(u._id),
            user_picture_default: avatar.includes('placeholder'),
            user_cover: cover,
            user_cover_full: cover,
            user_cover_default: !cover || cover.includes('blank'),
            user_verified: b.isVerified,
            user_email_verified: b.isEmailVerified,
            user_subscribed: b.isPro,
            package_name: b.packageName,
            user_is_admin: b.isAdmin,
            user_is_moderator: b.isModerator,
            user_is_founder: b.isFounder,
            user_trusted: b.isTrusted,
            user_spam_status: b.spamStatus,
            user_country: b.country.name,
            user_country_flag: b.country.flag,
            user_country_code: b.country.code,
            user_country_badge: b.country,
            user_badges: b.badges,
            user_started: Boolean(u.userStarted),
            profile_completion: computeProfileCompletion(u),
            user_activated: u.emailVerified !== false && u.status !== 'deactivated',
            user_banned: u.status === 'banned',
            user_approved: u.status !== 'pending',
            user_group: isAdmin ? 1 : (isModerator ? 2 : 3),
            user_chat_enabled: true,
            user_privacy_chat: u.privacy?.whoCanMessage || 'public',
            chat_sound: true,
            notifications_sound: true,
            user_live_requests_counter: reqList.length,
            friend_requests: reqList.length ? reqList : null,
            friend_requests_sent: sentList.length ? sentList : null,
            friend_requests_sent_total: sentList.length,
            user_live_messages_counter: 0,
            user_live_notifications_counter: unreadNotifs,
            notifications: notifList.length ? notifList : null,
            user_wallet_balance: Number(u.walletBalance || 0),
            user_points: Number(u.pointsBalance || 0),
            user_affiliate_balance: Number(u.affiliateBalance || 0),
            user_funding_balance: Number(u.fundingBalance || 0),
            user_market_balance: Number(u.marketBalance || 0),
            user_monetization_balance: Number(u.monetizationBalance || 0),
            user_biography: u.bio || '',
            user_work_title: u.designation || u.headline || wp.title || '',
            user_work_place: wp.company || '',
            user_work_url: wp.url || '',
            user_edu_school: ed.school || '',
            user_edu_major: ed.degree || '',
            user_edu_class: ed.endYear || '',
            user_current_city: u.location || '',
            user_hometown: u.hometown || '',
            user_birthdate: u.birthday ? new Date(u.birthday).toISOString().slice(0, 10) : '',
            user_gender: u.gender || '',
            can_add_posts: true,
            can_publish_posts: true,
            can_comment: true,
            can_upgrade_comments: true,
            can_add_stories: true,
            can_add_articles: true,
            can_add_products: true,
            can_sell_products: true,
            can_add_funding: true,
            can_raise_funding: true,
            can_add_jobs: true,
            can_add_courses: true,
            can_add_offers: true,
            can_add_pages: true,
            can_add_groups: true,
            can_add_events: true,
            can_create_events: true,
            can_add_forums: true,
            can_use_forums: true,
            can_add_reels: true,
            can_go_live: true,
            can_schedule_posts: true,
            can_boost_posts: true,
            can_boost_pages: true,
            can_boost_groups: true,
            can_boost_events: true,
            can_use_dating: true,
            can_use_ai: true,
            can_monetize_content: true,
            can_receive_tip: true,
            can_send_gifs: true,
            can_send_gifts: true,
            can_start_audio_call: true,
            can_start_video_call: true,
            can_upload_videos: true,
            can_upload_audios: true,
            can_upload_files: true,
            can_create_polls: true,
            can_add_polls_posts: true,
            can_create_activities: true,
            can_add_activity_posts: true,
            can_add_colored_posts: true,
            can_add_anonymous_posts: true,
            can_add_collaborative_posts: true,
            can_add_rich_text_posts: true,
            can_add_geolocation_posts: true,
            can_add_gif_posts: true,
            can_pick_categories: true,
            can_create_ads: true,
            can_invite_users: true,
            merits_balance: meritsBalance || {
                max: 5,
                remining: 5,
                sent: 0,
                received: 0,
            },
            ...(Array.isArray(conversations) && conversations.length > 0 ? { conversations } : {}),
            ...u,
        },
    };
}

function createSafeLocalsProxy(rawObj) {
    return new Proxy(rawObj, {
        get(target, prop) {
            if (prop in target) return target[prop];
            return undefined;
        },
        set(target, prop, value) {
            target[prop] = value;
            return true;
        },
    });
}

function normalizeIncludeName(tplName) {
    let clean = String(tplName || '').trim().replace(/^['"]|['"]$/g, '');
    clean = clean.replace(/\.tpl$/i, '');
    if (!clean.endsWith('.ejs')) clean += '.ejs';
    return clean;
}

const IS_PROD_TPL_CACHE = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');

function compileNovaTemplate(relFile) {
    const absPath = path.join(NOVA_VIEWS_DIR, relFile);
    const cached = COMPILED_CACHE.get(absPath);
    if (cached && IS_PROD_TPL_CACHE) {
        return cached.fn;
    }
    if (!fs.existsSync(absPath)) {
        if (IS_PROD_TPL_CACHE) COMPILED_CACHE.set(absPath, { mtimeMs: -1, fn: null });
        return null;
    }
    if (!IS_PROD_TPL_CACHE) {
        const stat = fs.statSync(absPath);
        if (cached && cached.mtimeMs === stat.mtimeMs) {
            return cached.fn;
        }
        const src = fs.readFileSync(absPath, 'utf8');
        const fn = ejs.compile(src, { filename: absPath, async: false });
        COMPILED_CACHE.set(absPath, { mtimeMs: stat.mtimeMs, fn });
        return fn;
    }
    const src = fs.readFileSync(absPath, 'utf8');
    const fn = ejs.compile(src, { filename: absPath, async: false });
    COMPILED_CACHE.set(absPath, { mtimeMs: 0, fn });
    return fn;
}

function buildSngineContext(req, res, extra = {}) {
    const cfg = req.platformConfig || {};
    const system = buildSystemObject(req, cfg, req.sngineEnabledLanguages);
    const convs = Array.isArray(extra?.conversations) ? extra.conversations : (req.sngineConversations || null);
    const user = mapUserToSngine(
        req.user,
        req.sngineStickers,
        convs,
        req.sngineMeritsBalance || null,
        req.sngineFriendRequests || null,
        req.sngineFriendRequestsSent || null,
        Array.isArray(extra?.notifications) ? extra.notifications : (req.sngineNotifications || null)
    );
    const langCode = system.language?.code || 'en_us';
    const dict = typeof getDictionary === 'function' ? getDictionary(langCode) : {};

    const __ = (text) => {
        const s = String(text ?? '');
        if (dict && dict[s]) return dict[s];
        return s;
    };

    const navHelpers = buildNavigationHelpers(system, user, __);

    const print_money = (amount, customSym = null) => {
        const sym = customSym || system.system_currency_symbol || '₦';
        const num = Number(amount) || 0;
        const hasFraction = Math.abs(num - Math.round(num)) > 0.0001;
        const decimals = (system.system_currency === 'USD' || hasFraction) ? 2 : 0;
        const formatted = numberFormat(num, decimals);
        return system.system_currency_dir === 'right' ? `${formatted}${sym}` : `${sym}${formatted}`;
    };

    const _mediaUrl = (uploadsBase, src) => {
        const s = String(src ?? '').trim();
        if (!s) return '';
        if (/^(https?:|data:|blob:|\/\/)/i.test(s)) return s;
        if (s.startsWith('/')) return s;
        const base = String(uploadsBase ?? '').replace(/\/+$/, '');
        return base ? `${base}/${s}` : `/${s}`;
    };

    const _get = (obj, ...keys) => {
        let cur = obj;
        for (const k of keys) {
            if (cur === null || cur === undefined) return undefined;
            cur = cur[k];
        }
        return cur;
    };

    const _setPath = (root, keys, val) => {
        if (!root || !Array.isArray(keys) || !keys.length) return val;
        let cur = root;
        for (let idx = 0; idx < keys.length - 1; idx += 1) {
            const k = keys[idx];
            if (cur[k] === null || cur[k] === undefined || typeof cur[k] !== 'object') {
                cur[k] = {};
            }
            cur = cur[k];
        }
        cur[keys[keys.length - 1]] = val;
        return val;
    };

    const get_youtube_id = (url) => {
        const s = String(url || '');
        const m = s.match(/(?:youtube\.com\/(?:[^\/]+\/.+\/|(?:v|e(?:mbed)?|shorts)\/|.*[?&]v=)|youtu\.be\/)([^"&?\/\s]{11})/i);
        return m ? m[1] : '';
    };

    const get_vimeo_id = (url) => {
        const s = String(url || '');
        const m = s.match(/vimeo\.com\/(?:channels\/(?:\w+\/)?|groups\/[^\/]*\/videos\/|album\/\d+\/video\/|video\/|)(\d+)/i);
        return m ? m[1] : '';
    };

    const FEELING_EMOJI_MAP = {
        happy: '😊', loved: '😍', satisfied: '😌', strong: '💪', sad: '😢', crazy: '🤪',
        tired: '😴', sleepy: '😪', confused: '😕', worried: '😟', angry: '😠', annoyed: '😒',
        shocked: '😱', down: '😔', confounded: '😖', excited: '🤩', blessed: '🙏', proud: '😎',
        grateful: '🙌', motivated: '🔥', celebrating: '🎉', watching: '📺', playing: '🎮',
        listening: '🎧', reading: '📚', traveling: '✈️', eating: '🍽️', drinking: '☕',
        attending: '🎟️', looking: '🔍',
    };
    const get_feeling_emoji = (icon) => {
        const key = String(icon || '').toLowerCase().trim();
        return FEELING_EMOJI_MAP[key] || '😊';
    };

    const get_payment_vat_value = (amount) => {
        const base = Number(amount) || 0;
        const vatRate = Number(system.payment_vat_percentage || 0);
        return system.payment_vat_enabled ? Number(((base * vatRate) / 100).toFixed(2)) : 0;
    };
    const get_payment_fees_value = (amount) => {
        const base = Number(amount) || 0;
        const feeRate = Number(system.payment_fees_percentage || 0);
        return system.payment_fees_enabled ? Number(((base * feeRate) / 100).toFixed(2)) : 0;
    };
    const get_payment_total_value = (amount, formatted = false) => {
        const base = Number(amount) || 0;
        const total = Number((base + get_payment_vat_value(base) + get_payment_fees_value(base)).toFixed(2));
        return formatted ? print_money(total) : total;
    };

    const _each = (iterable) => {
        if (!iterable) return [];
        if (Array.isArray(iterable)) return iterable.map((v, i) => [i, v]);
        if (typeof iterable === 'object') return Object.entries(iterable);
        return [];
    };

    const _mod = (val, modName, ...args) => {
        switch (String(modName || '').toLowerCase()) {
            case 'escape': return escapeHtml(val);
            case 'number_format': return numberFormat(val, args[0], args[1], args[2]);
            case 'default': return (val !== undefined && val !== null && val !== '') ? val : (args[0] ?? '');
            case 'date_format': return formatDatePhp(val, args[0]);
            case 'truncate': return truncateStr(val, args[0], args[1]);
            case 'trim': return String(val ?? '').trim();
            case 'replace': return String(val ?? '').split(String(args[0] ?? '')).join(String(args[1] ?? ''));
            case 'regex_replace': {
                try {
                    const raw = String(args[0] ?? '');
                    const m = raw.match(/^\/(.*)\/([gimsuy]*)$/);
                    const re = m ? new RegExp(m[1], m[2] || 'g') : new RegExp(raw, 'g');
                    return String(val ?? '').replace(re, String(args[1] ?? ''));
                } catch {
                    return String(val ?? '');
                }
            }
            case 'theme_module_icon': return themeModuleIcon(val, args[0], args[1]);
            case 'ucfirst': { const s = String(val ?? ''); return s ? s[0].toUpperCase() + s.slice(1) : ''; }
            case 'capitalize': return String(val ?? '').replace(/\b\w/g, (c) => c.toUpperCase());
            case 'lower':
            case 'strtolower': return String(val ?? '').toLowerCase();
            case 'upper':
            case 'strtoupper': return String(val ?? '').toUpperCase();
            case 'count': return Array.isArray(val) ? val.length : (val && typeof val === 'object' ? Object.keys(val).length : 0);
            case 'strlen': return String(val ?? '').length;
            case 'substr': return String(val ?? '').slice(Number(args[0]) || 0, args[1] !== undefined ? (Number(args[0]) || 0) + Number(args[1]) : undefined);
            case 'strip_tags': return stripTags(val);
            case 'nl2br': return nl2br(val);
            case 'abbreviate_count': return abbreviateCount(val);
            case 'print_money': return print_money(val, args[0]);
            case 'string_format': return sprintf(args[0] || '%s', val);
            case 'cat': return String(val ?? '') + String(args[0] ?? '');
            case 'html_entity_decode': return htmlEntityDecode(val);
            case 'filemtime': return String(Math.floor(Date.now() / 60000));
            case 'is_file': {
                const clean = String(val ?? '').replace(/^undefined/i, '').replace(/^\/+/, '');
                if (clean.startsWith('content/themes/nova/templates/')) {
                    const rel = clean.slice('content/themes/nova/templates/'.length).replace(/\.tpl$/i, '.ejs');
                    return fs.existsSync(path.join(NOVA_VIEWS_DIR, rel));
                }
                if (clean.startsWith('content/themes/nova/')) {
                    const rel = clean.slice('content/themes/nova/'.length);
                    return fs.existsSync(path.join(NOVA_PUBLIC_DIR, rel));
                }
                if (clean.startsWith('includes/assets/')) {
                    const rel = clean.slice('includes/assets/'.length);
                    return fs.existsSync(path.join(NOVA_PUBLIC_DIR, 'assets', rel));
                }
                if (clean.startsWith('node_modules/')) {
                    const rel = clean.slice('node_modules/'.length);
                    return fs.existsSync(path.join(NOVA_PUBLIC_DIR, 'vendor', rel));
                }
                return fs.existsSync(path.join(PROJECT_ROOT, 'public', clean));
            }
            case 'bottom_bar_items': return navHelpers.bottom_bar_items(val, Boolean(args[0]));
            case 'sidebar_items': return navHelpers.sidebar_items(val, args[0], Boolean(args[1]));
            case 'explore_items': return navHelpers.explore_items(val, args[0], Boolean(args[1]));
            case 'settings_nav_items': return navHelpers.settings_nav_items(val);
            case 'photo_layout': return navHelpers.photo_layout(val, args[0]);
            case 'user_card_details': return navHelpers.user_card_details(val);
            default: return val;
        }
    };

    const baseData = {
        system,
        user,
        control_panel: { url: user._is_admin ? 'admincp' : 'modcp' },
        secret: res.locals.csrfToken || '',
        csrfToken: res.locals.csrfToken || '',
        static_pages: req.sngineStaticPages || [
            { page_url: 'about', url: '/static/about', page_title: 'About', page_in_footer: true },
            { page_url: 'terms', url: '/static/terms', page_title: 'Terms', page_in_footer: true },
            { page_url: 'privacy', url: '/static/privacy', page_title: 'Privacy', page_in_footer: true },
            { page_url: 'cookies', url: '/static/cookies', page_title: 'Cookies', page_in_footer: true },
        ],
        sidebar_friends: req.sngineSidebarFriends || [],
        ads_campaigns: req.sngineAdsCampaigns || null,
        gifts: req.sngineGifts || [],
        page: 'index',
        view: '',
        sub_view: '',
        page_title: 'Grovia',
        page_description: system.system_description,
        page_image: '/images/pwa/icon-512.png',
        page_canonical: '',
        page_noindex: false,
        page_keywords: system.system_keywords,
        spam_notice: null,
        licence_page: '',
        licence_monetization: true,
        licence_module_installed: true,
        licence_info: {
            ui: 'active',
            kind: 'extended',
            billing: 'lifetime',
            updates_lifetime: true,
            updates_ended: false,
            support_timeleft: 365,
            key_masked: 'GRV-5100-EXTD-****-VERIFIED',
            message: 'Grovia Extended Monetization License is active and verified.',
            payload: {
                domain: (req.headers['x-forwarded-host'] || req.get('host') || 'mygrovia.com').split(',')[0].trim(),
                license_type: 'Extended',
                monetization: true,
                updates: true,
                support: true,
                purchased_at: '2026-01-01',
                support_expires_at: '2028-01-01',
            },
            timeline: {
                mode: 'perpetual',
                progress: 18,
                start_label: '2026',
                end_label: 'Lifetime',
            },
        },
        reactions: [
            { reaction: 'like', title: __('Like'), color: '#0f6fec', image: '/nova/images/reactions/like.png' },
            { reaction: 'love', title: __('Love'), color: '#f25268', image: '/nova/images/reactions/love.png' },
            { reaction: 'haha', title: __('Haha'), color: '#f3b715', image: '/nova/images/reactions/haha.png' },
            { reaction: 'yay', title: __('Yay'), color: '#f3b715', image: '/nova/images/reactions/yay.png' },
            { reaction: 'wow', title: __('Wow'), color: '#f3b715', image: '/nova/images/reactions/wow.png' },
            { reaction: 'sad', title: __('Sad'), color: '#f3b715', image: '/nova/images/reactions/sad.png' },
            { reaction: 'angry', title: __('Angry'), color: '#e74c3c', image: '/nova/images/reactions/angry.png' },
        ],
        smarty: {
            now: Math.floor(Date.now() / 1000),
            get: req.query || {},
            server: { REQUEST_URI: req.originalUrl || '/' },
            const: { ABSPATH: '', SYS_VER: '5.1.0' },
        },
        // Grovia locals pass-through
        currentUser: req.user || null,
        platformConfig: cfg,
        viewerLang: system.language?.short || 'en',
        viewerLangCode: langCode,
        viewerCurrency: req.viewerCurrency || 'NGN',
        viewerTimeZone: req.viewerTimeZone || '',
        viewerGeo: req.viewerGeo || null,
        pusherPublicConfig: res.locals.pusherPublicConfig || { enabled: false },
        daytime_msg_enabled: (req.cookies && req.cookies.dt_msg) ? false : Boolean(system.daytime_msg_enabled),
        ...extra,
    };

    const L = createSafeLocalsProxy(baseData);

    const helpers = {
        L,
        __,
        ENT_QUOTES: 3,
        ENT_COMPAT: 2,
        ENT_NOQUOTES: 0,
        ENT_HTML5: 48,
        _mediaUrl,
        _get,
        _setPath,
        _each,
        _mod,
        theme_assets: themeAssets,
        theme_module_icon: themeModuleIcon,
        hook: () => '',
        print_money,
        abbreviate_count: abbreviateCount,
        number_format: numberFormat,
        html_entity_decode: htmlEntityDecode,
        strip_tags: stripTags,
        nl2br,
        sprintf,
        str_repeat: (str, count) => String(str ?? '').repeat(Math.max(0, Number(count) || 0)),
        get_youtube_id,
        get_vimeo_id,
        get_feeling_emoji,
        get_payment_vat_value,
        get_payment_fees_value,
        get_payment_total_value,
        in_array: (needle, haystack) => Array.isArray(haystack) && haystack.includes(needle),
        isset: (v) => v !== undefined && v !== null,
        empty: (v) => !v || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !(v instanceof Date) && Object.keys(v).length === 0),
        is_empty: (v) => !v || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !(v instanceof Date) && Object.keys(v).length === 0),
        array_reverse: (arr) => (Array.isArray(arr) ? [...arr].reverse() : []),
        split: (sep, str) => String(str ?? '').split(sep),
        count: (v) => (Array.isArray(v) ? v.length : (v && typeof v === 'object' ? Object.keys(v).length : 0)),
        strlen: (v) => String(v ?? '').length,
        substr: (v, start, len) => {
            const s = String(v ?? '');
            const st = Number(start) || 0;
            if (len === undefined) return s.slice(st);
            const ln = Number(len);
            if (ln < 0) return s.slice(st, s.length + ln);
            return s.slice(st, st + ln);
        },
        strtolower: (v) => String(v ?? '').toLowerCase(),
        strtoupper: (v) => String(v ?? '').toUpperCase(),
        ucfirst: (v) => { const s = String(v ?? ''); return s ? s[0].toUpperCase() + s.slice(1) : ''; },
        trim: (v) => String(v ?? '').trim(),
        explode: (sep, s) => String(s ?? '').split(sep),
        implode: (sep, arr) => (Array.isArray(arr) ? arr.join(sep) : ''),
        json_encode: (v) => JSON.stringify(v ?? null),
        urlencode: (v) => encodeURIComponent(String(v ?? '')),
        is_array: (v) => Array.isArray(v) || (Boolean(v) && typeof v === 'object'),
        is_file: (f) => {
            const clean = String(f ?? '').replace(/^undefined/i, '').replace(/^\/+/, '');
            if (!globalThis.__GROVIA_IS_FILE_CACHE__) globalThis.__GROVIA_IS_FILE_CACHE__ = new Map();
            const cache = globalThis.__GROVIA_IS_FILE_CACHE__;
            if (IS_PROD_TPL_CACHE && cache.has(clean)) return cache.get(clean);
            let exists = false;
            if (clean.startsWith('content/themes/nova/templates/')) {
                const rel = clean.slice('content/themes/nova/templates/'.length).replace(/\.tpl$/i, '.ejs');
                exists = fs.existsSync(path.join(NOVA_VIEWS_DIR, rel));
            } else if (clean.startsWith('content/themes/nova/')) {
                const rel = clean.slice('content/themes/nova/'.length);
                exists = fs.existsSync(path.join(NOVA_PUBLIC_DIR, rel));
            } else if (clean.startsWith('includes/assets/')) {
                const rel = clean.slice('includes/assets/'.length);
                exists = fs.existsSync(path.join(NOVA_PUBLIC_DIR, 'assets', rel));
            } else if (clean.startsWith('node_modules/')) {
                const rel = clean.slice('node_modules/'.length);
                exists = fs.existsSync(path.join(NOVA_PUBLIC_DIR, 'vendor', rel));
            } else {
                exists = fs.existsSync(path.join(PROJECT_ROOT, 'public', clean));
            }
            if (IS_PROD_TPL_CACHE) cache.set(clean, exists);
            return exists;
        },
        filemtime: () => String(Math.floor(Date.now() / 60000)),
        date: (fmt, ts) => formatDatePhp(ts ? new Date(ts * 1000) : new Date(), fmt),
        str_replace: (search, replace, subject) => String(subject ?? '').split(String(search ?? '')).join(String(replace ?? '')),
        str_contains: (hay, needle) => String(hay ?? '').includes(String(needle ?? '')),
        str_starts_with: (hay, needle) => String(hay ?? '').startsWith(String(needle ?? '')),
        strpos: (hay, needle) => { const i = String(hay ?? '').indexOf(String(needle ?? '')); return i === -1 ? false : i; },
        array_slice: (arr, off, len) => (Array.isArray(arr) ? arr.slice(off, len !== undefined ? off + len : undefined) : []),
        array_keys: (obj) => (obj && typeof obj === 'object' ? Object.keys(obj) : []),
        array_merge: (...args) => args.reduce((acc, a) => (Array.isArray(a) ? acc.concat(a) : acc), []),
        intval: (v) => parseInt(v, 10) || 0,
        floatval: (v) => parseFloat(v) || 0,
        round: (v, p = 0) => Number((Number(v) || 0).toFixed(p)),
        floor: Math.floor,
        ceil: Math.ceil,
        abs: Math.abs,
        min: Math.min,
        max: Math.max,
        uniqid: () => Math.random().toString(36).slice(2, 10),
        ...navHelpers,
    };

    function makeInc(parentScope) {
        return function includePartial(tplFile, props = {}) {
            const rawName = String(tplFile || '').trim().replace(/^['"]|['"]$/g, '');
            // Support Smarty raw .svg includes such as `{include file='../images/svg/system/verified_badge.svg'}`
            if (/\.svg$/i.test(rawName)) {
                const svgRel = rawName.replace(/^\.\.\//, '').replace(/^\/+/, '');
                const svgKey = `rawsvg:${svgRel}`;
                if (!ICON_SVG_CACHE.has(svgKey)) {
                    const absSvg = path.join(NOVA_PUBLIC_DIR, svgRel);
                    if (fs.existsSync(absSvg)) {
                        ICON_SVG_CACHE.set(svgKey, fs.readFileSync(absSvg, 'utf8').replace(/^[\s\S]*?(?=<svg\b)/i, '').trim());
                    } else {
                        ICON_SVG_CACHE.set(svgKey, '');
                    }
                }
                return ICON_SVG_CACHE.get(svgKey) || '';
            }

            const norm = normalizeIncludeName(rawName);
            const fn = compileNovaTemplate(norm);
            if (!fn) return `<!-- missing nova partial: ${escapeHtml(norm)} -->`;
            const localKeys = new Set(Object.keys(props || {}));
            // Only explicit layout shell flags set by _header.tpl / admin header should propagate to sibling partials.
            // Never propagate child foreach loop variables (e.g. L.gift in _js_templates.tpl, L.static_page in _header.explore.tpl)
            // back to baseData, matching Smarty's scoped {include} semantics.
            const sharedLayoutFlags = new Set([
                '_site_header', '_site_shell', '_site_search', '_activation_alert', '_admin_shell',
            ]);
            const childRaw = Object.assign(Object.create(parentScope), props || {});
            const childL = new Proxy(childRaw, {
                get(target, prop) {
                    if (prop in target) return target[prop];
                    return undefined;
                },
                set(target, prop, value) {
                    target[prop] = value;
                    if (!localKeys.has(prop) && typeof prop === 'string' && sharedLayoutFlags.has(prop)) {
                        baseData[prop] = value;
                    }
                    return true;
                },
            });
            const childHelpers = { ...helpers, L: childL };
            childHelpers._inc = makeInc(childRaw);
            try {
                return fn(childHelpers);
            } catch (err) {
                if (process.env.NODE_ENV !== 'production') {
                    return `<!-- nova partial error (${escapeHtml(norm)}): ${escapeHtml(err.message)} -->`;
                }
                return '';
            }
        };
    }

    helpers._inc = makeInc(baseData);

    return helpers;
}

function renderNovaHtml(req, res, tplName, extra = {}) {
    const norm = normalizeIncludeName(tplName);
    const fn = compileNovaTemplate(norm);
    if (!fn) {
        throw new Error(`Nova template not found: ${norm}`);
    }
    const ctx = buildSngineContext(req, res, extra);
    return fn(ctx);
}

function renderNova(req, res, tplName, extra = {}, statusCode = 200) {
    const html = renderNovaHtml(req, res, tplName, extra);
    return res.status(statusCode).type('text/html; charset=utf-8').send(html);
}

async function sngineContextMiddleware(req, res, next) {
    // Fast-path for lightweight polling/realtime endpoints that never render Nova templates
    const reqPath = req.path || '';
    if (
        reqPath === '/includes/ajax/data/live.php'
        || reqPath === '/includes/ajax/chat/live.php'
        || reqPath === '/pusher/auth'
    ) {
        res.renderNova = (tplName, extra = {}, statusCode = 200) => renderNova(req, res, tplName, extra, statusCode);
        res.renderNovaHtml = (tplName, extra = {}) => renderNovaHtml(req, res, tplName, extra);
        return next();
    }
    try {
        const isAjax = reqPath.startsWith('/includes/ajax/');
        const [langs, stickers, staticPages, cachedAds, cachedGifts, cachedContacts] = await Promise.all([
            getEnabledLanguages(),
            getStickers(),
            getFooterStaticPages(),
            !isAjax
                ? getCachedCoreData('ctx:ads_campaigns', 45000, async () => {
                    const adDocs = await AdCampaign.find({ status: { $in: ['approved', 'active'] } })
                        .select('advertiserId biddingType title sponsorName content footerNote ctaUrl imageUrl placement')
                        .sort({ createdAt: -1 })
                        .limit(4)
                        .lean()
                        .catch(() => []);
                    return adDocs.length ? adDocs.map((a) => ({
                        campaign_id: String(a._id),
                        campaign_user_id: a.advertiserId ? String(a.advertiserId) : '',
                        campaign_bidding: a.biddingType || 'click',
                        ads_type: 'sidebar',
                        ads_title: a.title || a.sponsorName || 'Sponsored',
                        ads_description: a.content || a.footerNote || '',
                        ads_url: a.ctaUrl || '/ads',
                        ads_image: a.imageUrl || '/images/post/3by2/02.jpg',
                        ads_bidding: a.biddingType || 'click',
                        ads_placement: a.placement || 'sidebar',
                    })) : null;
                })
                : Promise.resolve(null),
            (!isAjax && req.user && req.user._id)
                ? getCachedCoreData('ctx:gifts', 120000, async () => {
                    const giftDocs = await Gift.find().select('title image price').limit(24).lean().catch(() => []);
                    return giftDocs.map((g) => ({
                        gift_id: String(g._id),
                        title: g.title || 'Gift',
                        image: g.image || '/nova/images/reactions/love.png',
                        points: Number(g.price || 10),
                    }));
                })
                : Promise.resolve([]),
            (!isAjax && req.user && req.user._id)
                ? getCachedCoreData('ctx:sidebar_contacts', 30000, async () => {
                    return User.find({ status: 'active' })
                        .select('firstName lastName username avatarUrl lastActiveAt isVerifiedBadge planTier role isFounder isTrusted country geo.country')
                        .sort({ lastActiveAt: -1 })
                        .limit(20)
                        .lean()
                        .catch(() => []);
                })
                : Promise.resolve([]),
        ]);
        req.sngineEnabledLanguages = langs;
        req.sngineStickers = stickers;
        req.sngineStaticPages = staticPages;
        if (!isAjax) req.sngineAdsCampaigns = cachedAds;

        if (req.user && req.user._id && (!isAjax || req.path.includes('merits'))) {
            const viewerIdStr = String(req.user._id);
            const maxMerits = Number(req.platformConfig?.sngineOptions?.merits_peroid_max || 5);
            const userCtx = await getCachedCoreData(`ctx:user:${viewerIdStr}:${isAjax ? 'a' : 'p'}`, 20000, async () => {
                const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
                const [sentMerits, recvMerits, incomingConns, sentConns, notifDocs] = await Promise.all([
                    Merit.countDocuments({ senderId: req.user._id, createdAt: { $gte: startOfMonth } }).catch(() => 0),
                    Merit.countDocuments({ recipientIds: req.user._id }).catch(() => 0),
                    !isAjax
                        ? Connection.find({ recipientId: req.user._id, status: 'pending' })
                            .populate('requesterId', 'firstName lastName username avatarUrl isVerifiedBadge planTier role isFounder isTrusted headline designation location country geo.country')
                            .sort({ createdAt: -1 })
                            .limit(30)
                            .lean()
                            .catch(() => [])
                        : Promise.resolve([]),
                    !isAjax
                        ? Connection.find({ requesterId: req.user._id, status: 'pending' })
                            .populate('recipientId', 'firstName lastName username avatarUrl isVerifiedBadge planTier role isFounder isTrusted headline designation location country geo.country')
                            .sort({ createdAt: -1 })
                            .limit(30)
                            .lean()
                            .catch(() => [])
                        : Promise.resolve([]),
                    !isAjax
                        ? Notification.find({ recipientId: req.user._id })
                            .populate('latestActorId', 'firstName lastName username avatarUrl')
                            .sort({ createdAt: -1 })
                            .limit(25)
                            .lean()
                            .catch(() => [])
                        : Promise.resolve([]),
                ]);
                return { sentMerits, recvMerits, incomingConns, sentConns, notifDocs };
            });
            const { sentMerits, recvMerits, incomingConns, sentConns, notifDocs } = userCtx;
            req.sngineMeritsBalance = {
                max: maxMerits,
                sent: sentMerits,
                received: recvMerits,
                remining: Math.max(0, maxMerits - sentMerits),
            };
            if (!isAjax) {
                req.sngineNotifications = notifDocs.map((n) => ({
                    notification_id: String(n._id),
                    seen: Boolean(n.isRead),
                    url: n.actionUrl || '/',
                    full_url: n.actionUrl || '/',
                    message: n.message || 'Activity',
                    icon: n.type === 'live' ? 'icon-[tabler--broadcast]' : 'icon-[tabler--bell]',
                    time: n.createdAt ? new Date(n.createdAt).toISOString() : '',
                    user_fullname: n.latestActorId ? ([n.latestActorId.firstName, n.latestActorId.lastName].filter(Boolean).join(' ') || n.latestActorId.username) : 'Grovia',
                    user_picture: n.latestActorId?.avatarUrl || '/images/avatar/placeholder.jpg',
                }));
                req.sngineFriendRequests = incomingConns
                    .filter((c) => c.requesterId && c.requesterId._id)
                    .map((c) => {
                        const u = c.requesterId;
                        const ub = resolveUserBadges(u);
                        return {
                            user_id: String(u._id),
                            user_name: u.username || '',
                            user_firstname: u.firstName || '',
                            user_lastname: u.lastName || '',
                            user_fullname: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Member',
                            user_picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
                            user_verified: ub.isVerified,
                            user_subscribed: ub.isPro,
                            user_is_admin: ub.isAdmin,
                            user_is_founder: ub.isFounder,
                            user_trusted: ub.isTrusted,
                            user_country: ub.country.name,
                            user_country_flag: ub.country.flag,
                            user_work_title: u.designation || u.headline || '',
                            user_current_city: u.location || '',
                            connection: 'request',
                            mutual_friends_count: 0,
                        };
                    });
                req.sngineFriendRequestsSent = sentConns
                    .filter((c) => c.recipientId && c.recipientId._id)
                    .map((c) => {
                        const u = c.recipientId;
                        const ub = resolveUserBadges(u);
                        return {
                            user_id: String(u._id),
                            user_name: u.username || '',
                            user_firstname: u.firstName || '',
                            user_lastname: u.lastName || '',
                            user_fullname: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username || 'Member',
                            user_picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
                            user_verified: ub.isVerified,
                            user_subscribed: ub.isPro,
                            user_is_admin: ub.isAdmin,
                            user_is_founder: ub.isFounder,
                            user_trusted: ub.isTrusted,
                            user_country: ub.country.name,
                            user_country_flag: ub.country.flag,
                            user_work_title: u.designation || u.headline || '',
                            user_current_city: u.location || '',
                            connection: 'cancel',
                            mutual_friends_count: 0,
                        };
                    });
                req.sngineSidebarFriends = (cachedContacts || [])
                    .filter((u) => String(u._id) !== viewerIdStr)
                    .slice(0, 18)
                    .map((u) => {
                        const ub = resolveUserBadges(u);
                        return {
                            user_id: String(u._id),
                            user_name: u.username,
                            user_firstname: u.firstName || '',
                            user_lastname: u.lastName || '',
                            user_fullname: [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username,
                            user_picture: u.avatarUrl || '/images/avatar/placeholder.jpg',
                            user_verified: ub.isVerified,
                            user_country_flag: ub.country.flag,
                            user_is_online: Boolean(u.lastActiveAt && (Date.now() - new Date(u.lastActiveAt).getTime()) < 600000),
                            user_last_seen: u.lastActiveAt ? new Date(u.lastActiveAt).toISOString() : '',
                        };
                    });
                req.sngineGifts = cachedGifts;
            }
        }
        const queryLang = req.query && typeof req.query.lang === 'string' ? req.query.lang.trim() : '';
        if (queryLang) {
            const matched = langs.find((l) => l.code === queryLang.toLowerCase())
                || langs.find((l) => l.short === queryLang.toLowerCase().slice(0, 2))
                || resolveLanguageMeta(queryLang);
            if (matched) {
                req.sngineLangCode = matched.code;
                req.viewerLang = matched.short;
                const cookieOpts = { maxAge: 365 * 24 * 60 * 60 * 1000, path: '/', sameSite: 'lax' };
                res.cookie('s_lang', matched.code, cookieOpts);
                res.cookie('social_lang', matched.short, cookieOpts);
                if (req.user && req.user._id) {
                    User.updateOne({ _id: req.user._id }, { $set: { preferredLanguage: matched.code } }).catch(() => {});
                }
            }
        } else {
            const raw = (req.cookies && (req.cookies.s_lang || req.cookies.social_lang))
                || (req.user && req.user.preferredLanguage)
                || req.viewerLang
                || 'en_us';
            const matched = langs.find((l) => l.code === raw)
                || langs.find((l) => l.short === String(raw).toLowerCase().slice(0, 2))
                || resolveLanguageMeta(raw);
            req.sngineLangCode = matched.code;
            req.viewerLang = matched.short;
        }
    } catch {
        req.sngineEnabledLanguages = SNGINE_LANGUAGES;
    }
    res.renderNova = (tplName, extra = {}, statusCode = 200) => renderNova(req, res, tplName, extra, statusCode);
    res.renderNovaHtml = (tplName, extra = {}) => renderNovaHtml(req, res, tplName, extra);
    return next();
}

module.exports = {
    DEFAULT_SOCIAL_LINKS,
    resolveSocialLinksConfig,
    extractSocialLinksValues,
    formatEntitySocialLinks,
    buildSngineContext,
    buildSystemObject,
    mapUserToSngine,
    renderNova,
    renderNovaHtml,
    sngineContextMiddleware,
    invalidateLanguageCache,
};
