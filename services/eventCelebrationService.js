const {
    User,
    Event,
    EventRsvp,
    CelebrationWish,
} = require('../models');
const { getViewerGraph } = require('./feedRankerService');
const { computeLocationRelevance } = require('./locationService');
const { getUnviewedStoryAuthorsSet } = require('./messagingService');
const { getDatePartsInTz, safeIntlLocale } = require('../utils/text');

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

function computeDaysUntilMonthDay(dateVal, now = new Date(), timeZone = null) {
    if (!dateVal) return null;
    const d = new Date(dateVal);
    if (Number.isNaN(d.getTime())) return null;
    const nowParts = getDatePartsInTz(now, timeZone);
    const yr = nowParts ? nowParts.year : now.getFullYear();
    const mo = nowParts ? nowParts.month : now.getMonth();
    const dy = nowParts ? nowParts.day : now.getDate();
    const today = new Date(yr, mo, dy);
    let next = new Date(yr, d.getMonth(), d.getDate());
    if (next < today) {
        next = new Date(yr + 1, d.getMonth(), d.getDate());
    }
    return Math.round((next - today) / 86400000);
}

function parseStartDateInfo(startDateStr, now = new Date()) {
    if (!startDateStr || typeof startDateStr !== 'string') return null;
    const str = startDateStr.trim();
    if (!str) return null;

    // Match "May 2015", "Dec 2023", "December 2021"
    const mWord = str.match(/^([A-Za-z]+)\s+(\d{4})$/);
    if (mWord) {
        const mIdx = MONTH_NAMES.indexOf(mWord[1].slice(0, 3).toLowerCase());
        const yr = parseInt(mWord[2], 10);
        if (mIdx >= 0 && yr > 1950 && yr <= now.getFullYear()) {
            const years = now.getFullYear() - yr;
            return { month: mIdx, year: yr, years };
        }
    }

    const parsed = new Date(str);
    if (!Number.isNaN(parsed.getTime())) {
        const years = now.getFullYear() - parsed.getFullYear();
        return { month: parsed.getMonth(), year: parsed.getFullYear(), years };
    }
    return null;
}

function formatEventScheduleText(ev, { timeZone = null, lang = 'en' } = {}) {
    const dt = ev.startAt ? new Date(ev.startAt) : null;
    if (!dt || Number.isNaN(dt.getTime())) {
        return [ev.startDate, ev.startTime].filter(Boolean).join(' at ') || 'Upcoming';
    }
    const locale = safeIntlLocale(lang);
    const tzOpt = timeZone ? { timeZone } : {};
    let weekday; let mon; let day; let time;
    try {
        weekday = dt.toLocaleDateString(locale, { ...tzOpt, weekday: 'short' });
        mon = dt.toLocaleDateString(locale, { ...tzOpt, month: 'short' });
        day = getDatePartsInTz(dt, timeZone)?.day || dt.getDate();
        time = ev.startTime || dt.toLocaleTimeString(locale, { ...tzOpt, hour: 'numeric', minute: '2-digit' });
    } catch {
        weekday = dt.toLocaleDateString(locale, { weekday: 'short' });
        mon = dt.toLocaleDateString(locale, { month: 'short' });
        day = dt.getDate();
        time = ev.startTime || dt.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
    }
    return `${weekday}, ${mon} ${day} at ${time}`;
}

async function enrichEvents(events, viewerId = null, viewerGeo = null, { timeZone = null, lang = 'en' } = {}) {
    if (!Array.isArray(events) || !events.length) return [];
    const eventIds = events.map((e) => e._id);
    const rsvps = await EventRsvp.find({
        eventId: { $in: eventIds },
        status: { $in: ['going', 'interested'] },
    })
        .populate('userId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
        .sort({ createdAt: -1 })
        .lean();

    const avatarsMap = new Map();
    const viewerStatusMap = new Map();
    for (const r of rsvps) {
        const eid = String(r.eventId);
        if (viewerId && r.userId && String(r.userId._id) === String(viewerId)) {
            viewerStatusMap.set(eid, r.status);
        }
        if (r.userId) {
            if (!avatarsMap.has(eid)) avatarsMap.set(eid, []);
            const list = avatarsMap.get(eid);
            if (list.length < 4 && !list.some((u) => String(u._id) === String(r.userId._id))) {
                list.push({
                    _id: r.userId._id,
                    fullName: [r.userId.firstName, r.userId.lastName].filter(Boolean).join(' '),
                    username: r.userId.username,
                    avatarUrl: r.userId.avatarUrl || '/images/avatar/01.jpg',
                    isVerifiedBadge: Boolean(r.userId.isVerifiedBadge || r.userId.planTier === 'pro'),
                });
            }
        }
    }

    const locale = safeIntlLocale(lang);
    const tzOpt = timeZone ? { timeZone } : {};
    return events.map((ev) => {
        const eid = String(ev._id);
        const attendees = avatarsMap.get(eid) || [];
        const totalAttending = Math.max((ev.goingCount || 0) + (ev.interestedCount || 0), attendees.length);
        const extraCount = Math.max(0, totalAttending - attendees.length);
        const dt = ev.startAt ? new Date(ev.startAt) : new Date();
        const rel = computeLocationRelevance(ev, viewerGeo);
        const parts = getDatePartsInTz(dt, timeZone);
        let monthShort; let weekdayShort;
        try {
            monthShort = dt.toLocaleDateString(locale, { ...tzOpt, month: 'short' });
            weekdayShort = dt.toLocaleDateString(locale, { ...tzOpt, weekday: 'short' });
        } catch {
            monthShort = dt.toLocaleDateString(locale, { month: 'short' });
            weekdayShort = dt.toLocaleDateString(locale, { weekday: 'short' });
        }
        return {
            ...ev,
            scheduleText: formatEventScheduleText(ev, { timeZone, lang }),
            dayNum: parts ? parts.day : dt.getDate(),
            monthShort,
            weekdayShort,
            viewerRsvpStatus: viewerStatusMap.get(eid) || null,
            attendeeAvatars: attendees,
            extraAttendeesCount: extraCount,
            distanceKm: rel.distanceKm,
            locationBoost: rel.boost,
        };
    });
}

async function queryEvents({ viewerId = null, tab = 'top', category = '', from = '', to = '', limit = 24, viewerGeo = null, timeZone = null, lang = 'en' } = {}) {
    const filter = { isCancelled: false };
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    if (category && !['all', 'select genre', 'category'].includes(category.toLowerCase())) {
        filter.category = new RegExp(`^${category.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    }

    if (from || to) {
        filter.startAt = {};
        if (from) {
            const dFrom = new Date(from);
            if (!Number.isNaN(dFrom.getTime())) filter.startAt.$gte = dFrom;
        }
        if (to) {
            const dTo = new Date(to);
            if (!Number.isNaN(dTo.getTime())) {
                dTo.setHours(23, 59, 59, 999);
                filter.startAt.$lte = dTo;
            }
        }
        if (!Object.keys(filter.startAt).length) delete filter.startAt;
    }

    let sortSpec = { startAt: 1, goingCount: -1 };

    if (tab === 'online') {
        filter.isOnline = true;
    } else if (tab === 'this_week') {
        const nextWeek = new Date(startOfToday.getTime() + 7 * 86400000);
        filter.startAt = { ...(filter.startAt || {}), $gte: startOfToday, $lte: nextWeek };
    } else if (tab === 'local') {
        filter.isOnline = false;
    } else if (tab === 'friends' && viewerId) {
        const graph = await getViewerGraph(viewerId);
        const friendIds = [...graph.friendIds];
        const rsvpEventIds = friendIds.length
            ? await EventRsvp.distinct('eventId', { userId: { $in: friendIds }, status: { $in: ['going', 'interested'] } })
            : [];
        filter.$or = [{ creatorId: { $in: friendIds } }, { _id: { $in: rsvpEventIds } }];
    } else if (tab === 'following' && viewerId) {
        const graph = await getViewerGraph(viewerId);
        const followingIds = [...graph.followingUserIds];
        const rsvpEventIds = followingIds.length
            ? await EventRsvp.distinct('eventId', { userId: { $in: followingIds }, status: { $in: ['going', 'interested'] } })
            : [];
        filter.$or = [{ creatorId: { $in: followingIds } }, { _id: { $in: rsvpEventIds } }];
    } else {
        // top
        sortSpec = { isFeatured: -1, goingCount: -1, interestedCount: -1, startAt: 1 };
    }

    const [rawEvents, allCategories] = await Promise.all([
        Event.find(filter)
            .sort(sortSpec)
            .limit(limit)
            .populate('creatorId', 'firstName lastName username avatarUrl')
            .lean(),
        Event.distinct('category', { isCancelled: false }),
    ]);

    const events = await enrichEvents(rawEvents, viewerId, viewerGeo, { timeZone, lang });
    if (viewerGeo && (tab === 'local' || tab === 'top')) {
        events.sort((a, b) => {
            if (tab === 'local') {
                const da = a.distanceKm ?? 999999;
                const db = b.distanceKm ?? 999999;
                if (da !== db) return da - db;
            }
            const scoreA = (a.isFeatured ? 10 : 0) + (a.locationBoost || 1) * 5 + Math.log1p(a.goingCount || 0);
            const scoreB = (b.isFeatured ? 10 : 0) + (b.locationBoost || 1) * 5 + Math.log1p(b.goingCount || 0);
            return scoreB - scoreA;
        });
    }
    const categories = (allCategories || []).filter(Boolean).sort();
    return { events, categories };
}

async function getCelebrationsData(viewer, { timeZone = null, lang = 'en' } = {}) {
    const now = new Date();
    const nowParts = getDatePartsInTz(now, timeZone);
    const prefs = viewer.notificationPrefs || {};
    const mutedSet = new Set((prefs.mutedUserIds || []).map(String));
    const dismissedSet = new Set(prefs.dismissedCelebrationKeys || []);
    const mutedTypes = new Set(prefs.mutedTypes || []);

    const graph = await getViewerGraph(viewer._id);
    const socialIds = new Set([...graph.friendIds, ...graph.followingUserIds].map(String));

    const [users, recentWishes, upcomingEvents] = await Promise.all([
        User.find({ _id: { $ne: viewer._id }, status: 'active' })
            .select('firstName lastName username avatarUrl headline birthday workplaces lastActiveAt isVerifiedBadge planTier privacyPrefs.hideBirthday')
            .limit(60)
            .lean(),
        CelebrationWish.find({
            senderId: viewer._id,
            createdAt: { $gte: new Date(Date.now() - 14 * 86400000) },
        }).lean(),
        Event.find({ isCancelled: false, startAt: { $gte: new Date(now.getFullYear(), now.getMonth(), now.getDate()) } })
            .sort({ startAt: 1 })
            .limit(8)
            .lean(),
    ]);

    const wishedByRecipient = new Map();
    for (const w of recentWishes) {
        const key = `${w.recipientId}:${w.occasionType || 'birthday'}`;
        if (!wishedByRecipient.has(key)) wishedByRecipient.set(key, w.message);
    }

    const todayItems = [];
    const upcomingItems = [];

    const isOnlineRecently = (u) => u.lastActiveAt && (Date.now() - new Date(u.lastActiveAt).getTime()) < 15 * 60 * 1000;

    // 1. Birthdays & Work Anniversaries
    for (const u of users) {
        const uid = String(u._id);
        if (mutedSet.has(uid)) continue;
        const fullName = [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username;

        // Birthday check (respect privacyPrefs.hideBirthday)
        const daysToBday = u.privacyPrefs?.hideBirthday ? null : computeDaysUntilMonthDay(u.birthday, now, timeZone);
        if (daysToBday !== null) {
            const bKey = `bday:${uid}`;
            if (!dismissedSet.has(bKey)) {
                const bDate = new Date(u.birthday);
                const yRef = nowParts ? nowParts.year : now.getFullYear();
                const mRef = nowParts ? nowParts.month : now.getMonth();
                const dRef = nowParts ? nowParts.day : now.getDate();
                const nextBdayDate = new Date(yRef, bDate.getMonth(), bDate.getDate());
                if (nextBdayDate < new Date(yRef, mRef, dRef)) {
                    nextBdayDate.setFullYear(yRef + 1);
                }
                const item = {
                    key: bKey,
                    kind: 'birthday',
                    userId: uid,
                    user: {
                        _id: uid,
                        fullName,
                        username: u.username,
                        avatarUrl: u.avatarUrl || '/images/avatar/01.jpg',
                        isVerifiedBadge: Boolean(u.isVerifiedBadge || u.planTier === 'pro'),
                        isOnline: isOnlineRecently(u) || socialIds.has(uid),
                    },
                    isToday: daysToBday === 0,
                    daysUntil: daysToBday,
                    dateLabel: daysToBday === 0
                        ? 'Today'
                        : `${nextBdayDate.getDate()} ${nextBdayDate.toLocaleDateString('en-US', { month: 'long' })}`,
                    alreadyWishedMessage: wishedByRecipient.get(`${uid}:birthday`) || '',
                    sortOrder: daysToBday,
                };
                if (daysToBday === 0) todayItems.push(item);
                else if (daysToBday <= 45) upcomingItems.push(item);
            }
        }

        // Work Anniversary check
        if (Array.isArray(u.workplaces) && u.workplaces.length) {
            const currentWork = u.workplaces.find((w) => w.isCurrent) || u.workplaces[0];
            const info = parseStartDateInfo(currentWork?.startDate, now);
            if (info && info.years >= 1) {
                const aKey = `anniv:${uid}`;
                if (!dismissedSet.has(aKey)) {
                    const mDiff = (info.month - now.getMonth() + 12) % 12;
                    if (mDiff === 0 || mDiff === 1) {
                        const targetMonthName = new Date(now.getFullYear(), info.month, 15).toLocaleDateString('en-US', { month: 'long' });
                        const item = {
                            key: aKey,
                            kind: 'anniversary',
                            userId: uid,
                            user: {
                                _id: uid,
                                fullName,
                                username: u.username,
                                avatarUrl: u.avatarUrl || '/images/avatar/01.jpg',
                                isOnline: isOnlineRecently(u),
                            },
                            company: currentWork.company,
                            years: info.years,
                            isToday: mDiff === 0,
                            dateLabel: mDiff === 0 ? `${info.years} year${info.years > 1 ? 's' : ''}` : `15 ${targetMonthName}`,
                            alreadyWishedMessage: wishedByRecipient.get(`${uid}:anniversary`) || '',
                            sortOrder: mDiff === 0 ? 1 : 20,
                        };
                        if (mDiff === 0) todayItems.push(item);
                        else upcomingItems.push(item);
                    }
                }
            }
        }
    }

    // 2. Friends / Network Attending Upcoming Events
    if (upcomingEvents.length) {
        const eventRsvps = await EventRsvp.find({
            eventId: { $in: upcomingEvents.map((e) => e._id) },
            userId: { $ne: viewer._id },
            status: { $in: ['going', 'interested'] },
        })
            .populate('userId', 'firstName lastName username avatarUrl isVerifiedBadge planTier')
            .lean();

        const rsvpsByEvent = new Map();
        for (const r of eventRsvps) {
            if (!r.userId || mutedSet.has(String(r.userId._id))) continue;
            const eid = String(r.eventId);
            if (!rsvpsByEvent.has(eid)) rsvpsByEvent.set(eid, []);
            rsvpsByEvent.get(eid).push(r.userId);
        }

        for (const ev of upcomingEvents) {
            const eid = String(ev._id);
            const eKey = `event:${eid}`;
            if (dismissedSet.has(eKey)) continue;
            const attendees = rsvpsByEvent.get(eid) || [];
            if (!attendees.length) continue;

            // Prioritize friends/following in naming
            attendees.sort((a, b) => (socialIds.has(String(b._id)) ? 1 : 0) - (socialIds.has(String(a._id)) ? 1 : 0));
            const lead = attendees[0];
            const leadName = [lead.firstName, lead.lastName].filter(Boolean).join(' ').trim() || lead.username;
            const othersCount = Math.max(0, (ev.goingCount || attendees.length) - 1);
            const evDate = new Date(ev.startAt);
            const daysAway = Math.max(0, Math.round((evDate - now) / 86400000));

            const evItem = {
                key: eKey,
                kind: 'event',
                userId: String(lead._id),
                event: {
                    _id: eid,
                    title: ev.title,
                    dayNum: evDate.getDate(),
                    monthShort: evDate.toLocaleDateString('en-US', { month: 'short' }),
                    venueBadge: ev.isOnline ? 'Online' : (ev.location || 'Event'),
                },
                leadUser: {
                    _id: String(lead._id),
                    fullName: leadName,
                    username: lead.username,
                    avatarUrl: lead.avatarUrl || '/images/avatar/05.jpg',
                },
                othersCount,
                ctaText: daysAway <= 7 ? 'View event' : 'Join now',
                sortOrder: daysAway,
            };

            if (daysAway <= 7) todayItems.push(evItem);
            else upcomingItems.push(evItem);
        }
    }

    const celUserIds = [];
    for (const item of [...todayItems, ...upcomingItems]) {
        if (item.user?._id) celUserIds.push(item.user._id);
        if (item.leadUser?._id) celUserIds.push(item.leadUser._id);
    }
    const unseenStoryAuthors = await getUnviewedStoryAuthorsSet(viewer._id, celUserIds);
    for (const item of [...todayItems, ...upcomingItems]) {
        if (item.user?._id) item.user.hasUnviewedStory = unseenStoryAuthors.has(String(item.user._id));
        if (item.leadUser?._id) item.leadUser.hasUnviewedStory = unseenStoryAuthors.has(String(item.leadUser._id));
    }

    todayItems.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
    upcomingItems.sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));

    return {
        todayItems,
        upcomingItems,
        prefs: {
            birthdaysEnabled: prefs.birthdays !== false,
            eventsEnabled: prefs.events !== false,
            celebrationsMuted: mutedTypes.has('celebration'),
        },
    };
}

module.exports = {
    enrichEvents,
    queryEvents,
    getCelebrationsData,
    formatEventScheduleText,
};
