'use strict';

const { DatingProfile, User } = require('../../models');
const { isOid, toSngineUser } = require('../../services/sngineCoreService');

function buildDatingCard(u, dp, opts = {}) {
    const su = toSngineUser(u);
    const photos = dp && Array.isArray(dp.photos) && dp.photos.length
        ? dp.photos.map((p) => (typeof p === 'string' ? p : p.url)).filter(Boolean)
        : [su.user_picture];
    const birthYear = u.birthday ? new Date(u.birthday).getFullYear() : 1998;
    const age = Math.max(18, Math.min(80, new Date().getFullYear() - birthYear));
    const interestMap = opts.interestMap || new Map();
    const myInterestSet = opts.myInterestSet || new Set();
    const rawInterests = (dp && Array.isArray(dp.interests)) ? dp.interests : [];
    const interests = rawInterests.map((item) => {
        const key = String(item);
        const meta = interestMap.get(key) || interestMap.get(key.toLowerCase());
        return {
            interest_id: meta ? meta.interest_id : key,
            icon: meta ? meta.icon : '✨',
            title: meta ? meta.title : key,
            shared: myInterestSet.has(key) || (meta ? myInterestSet.has(meta.interest_id) : false),
        };
    });
    const sharedCount = interests.filter((i) => i.shared).length;
    const matchScore = Math.min(99, Math.max(62, 68 + sharedCount * 8));
    return {
        ...su,
        id: su.user_id,
        user_id: su.user_id,
        user_name: su.user_name,
        name: su.user_firstname || su.name,
        fullname: su.name,
        picture: photos[0] || su.user_picture,
        photo: photos[0] || su.user_picture,
        verified: Boolean(su.user_verified),
        online: Boolean(su.user_is_online),
        age,
        gender_name: u.gender || '',
        bio: (dp && dp.bio) || u.bio || 'Student & builder on Grovia',
        city: (dp && dp.city) || u.location || 'Lagos, Nigeria',
        distance: 5,
        match: matchScore,
        shared: sharedCount,
        photos,
        interests,
        time: opts.matchTime || new Date().toISOString(),
    };
}

/**
 * Handles all 3 Sngine includes/ajax/dating/*.php actions: profile.php, swipe.php, purchase.php.
 */
async function handleDatingAjax(req, res) {
    const action = String(req.params.action || '').replace(/\.php$/i, '');
    const body = { ...(req.query || {}), ...(req.body || {}) };
    const viewer = req.user || null;
    if (!viewer) return res.status(401).json({ error: true, message: 'Sign in required.' });

    try {
        if (action === 'profile') {
            const doAct = String(body.do || 'save');
            if (doAct === 'photo_add' && body.source) {
                const dp = await DatingProfile.findOneAndUpdate(
                    { userId: viewer._id },
                    { $push: { photos: { url: String(body.source), order: 0 } } },
                    { upsert: true, returnDocument: 'after' }
                );
                const mappedPhotos = (dp.photos || []).map((p) => ({
                    photo_id: String(p._id),
                    url: p.url,
                    status: 'approved',
                }));
                const last = mappedPhotos[mappedPhotos.length - 1];
                const photosHtml = res.renderNovaHtml('__dating_photos.tpl', { dating_photos: mappedPhotos });
                return res.json({ ok: true, id: last ? last.photo_id : '', source: body.source, photos: photosHtml });
            }
            if (doAct === 'photo_delete' && isOid(body.id)) {
                const dp = await DatingProfile.findOneAndUpdate(
                    { userId: viewer._id },
                    { $pull: { photos: { _id: body.id } } },
                    { returnDocument: 'after' }
                );
                const mappedPhotos = ((dp && dp.photos) || []).map((p) => ({
                    photo_id: String(p._id),
                    url: p.url,
                    status: 'approved',
                }));
                const photosHtml = res.renderNovaHtml('__dating_photos.tpl', { dating_photos: mappedPhotos });
                return res.json({ ok: true, photos: photosHtml });
            }
            if (doAct === 'photos_sort') {
                return res.json({ ok: true });
            }
            if (doAct === 'status') {
                await DatingProfile.findOneAndUpdate(
                    { userId: viewer._id },
                    { $set: { active: body.status !== 'paused' && body.status !== 'off' } },
                    { upsert: true }
                );
                return res.json({ ok: true, callback: 'window.location.reload();' });
            }
            if (doAct === 'delete') {
                await DatingProfile.deleteOne({ userId: viewer._id });
                return res.json({ callback: 'window.location.href = "/dating";' });
            }

            const interestsRaw = body.interests || body['interests[]'];
            const interests = Array.isArray(interestsRaw)
                ? interestsRaw.map(String)
                : (typeof interestsRaw === 'string' && interestsRaw ? interestsRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined);

            const setFields = {
                bio: String(body.bio || body.about || '').trim(),
                gender: String(body.gender || viewer.gender || ''),
                lookingFor: String(body.looking_for || body.gender_preference || 'all'),
                minAge: Math.max(18, Number(body.min_age || 18)),
                maxAge: Math.min(99, Number(body.max_age || 50)),
                city: String(body.city || viewer.location || 'Lagos'),
                active: true,
            };
            if (interests) setFields.interests = interests;

            await DatingProfile.findOneAndUpdate(
                { userId: viewer._id },
                { $set: setFields },
                { upsert: true, new: true }
            );
            return res.json({ success: true, message: 'Dating profile saved.', callback: 'window.location.href = "/dating";' });
        }

        if (action === 'swipe') {
            const doAct = String(body.do || 'swipe');
            if (doAct === 'deck') {
                const excludeRaw = body.exclude || body['exclude[]'] || [];
                const excludeIds = (Array.isArray(excludeRaw) ? excludeRaw : [excludeRaw]).filter(isOid);
                excludeIds.push(String(viewer._id));
                const [users, dps] = await Promise.all([
                    User.find({ _id: { $nin: excludeIds }, status: 'active' }).limit(10).lean(),
                    DatingProfile.find({ userId: { $nin: excludeIds } }).lean(),
                ]);
                const dpByUser = new Map(dps.map((d) => [String(d.userId), d]));
                const cardsList = users.map((u) => buildDatingCard(u, dpByUser.get(String(u._id))));
                const html = cardsList.length ? res.renderNovaHtml('ajax.dating.cards.tpl', { cards: cardsList }) : '';
                return res.json({ cards: html, exhausted: cardsList.length < 10 });
            }

            if (doAct === 'rewind') {
                await DatingProfile.updateOne({ userId: viewer._id }, { $pop: { swipes: 1 } });
                return res.json({ ok: true, callback: 'window.location.reload();' });
            }

            if (doAct === 'unmatch') {
                const targetId = String(body.id || body.target_id || '');
                if (isOid(targetId)) {
                    await Promise.all([
                        DatingProfile.updateOne({ userId: viewer._id }, { $pull: { matches: { userId: targetId } } }),
                        DatingProfile.updateOne({ userId: targetId }, { $pull: { matches: { userId: viewer._id } } }),
                    ]);
                    if (body.block === true || body.block === 'true') {
                        await User.updateOne({ _id: viewer._id }, { $addToSet: { blockedUserIds: targetId } });
                    }
                }
                return res.json({ ok: true });
            }

            const targetId = String(body.target_id || body.user_id || body.id || '');
            const rawAction = String(body.action || 'like');
            const swipeType = rawAction === 'super' ? 'superlike' : (['like', 'pass', 'superlike'].includes(rawAction) ? rawAction : 'like');
            let matched = false;
            let matchTemplate = '';
            let me = null;
            if (isOid(targetId)) {
                me = await DatingProfile.findOneAndUpdate(
                    { userId: viewer._id },
                    { $push: { swipes: { targetUserId: targetId, action: swipeType } } },
                    { upsert: true, returnDocument: 'after' }
                );
                if (swipeType === 'like' || swipeType === 'superlike') {
                    const other = await DatingProfile.findOne({ userId: targetId, 'swipes.targetUserId': viewer._id, 'swipes.action': { $in: ['like', 'superlike'] } });
                    if (other) {
                        matched = true;
                        if (!me.matches.some((m) => String(m.userId) === targetId)) {
                            me.matches.push({ userId: targetId });
                            await me.save();
                        }
                        if (!other.matches.some((m) => String(m.userId) === String(viewer._id))) {
                            other.matches.push({ userId: viewer._id });
                            await other.save();
                        }
                        const otherUser = await User.findById(targetId).lean();
                        if (otherUser) {
                            const matchCard = buildDatingCard(otherUser, other);
                            try {
                                matchTemplate = res.renderNovaHtml('ajax.dating.match.tpl', { match: matchCard, card: matchCard });
                            } catch {}
                        }
                    }
                }
            }
            return res.json({
                ok: true,
                matched,
                template: matchTemplate,
                balance: {
                    super_likes: me ? (me.superLikesCount ?? 5) : 5,
                    swipes_left: 50,
                },
            });
        }

        if (action === 'purchase') {
            await DatingProfile.findOneAndUpdate(
                { userId: viewer._id },
                { $inc: { superLikesCount: 5 }, $push: { purchases: { itemType: body.do || body.item || 'boost', amount: Number(body.amount || 500) } } },
                { upsert: true }
            );
            return res.json({ success: true, message: 'Dating perk activated!' });
        }

        return res.json({ ok: true });
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Dating action failed.' });
    }
}

module.exports = { handleDatingAjax };
