'use strict';

const { DatingProfile, User, SystemCatalog, Connection } = require('../../models');
const { isOid, toSngineUser } = require('../../services/sngineCoreService');

function parseBoolFlag(v) {
    return v === true || v === 'true' || v === 'on' || v === '1' || v === 1;
}

function normalizeArrayInput(raw) {
    if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean);
    if (typeof raw === 'string' && raw.trim()) {
        return raw.split(',').map((x) => x.trim()).filter(Boolean);
    }
    return [];
}

function resolveAge(birthday) {
    if (!birthday) return 24;
    const d = new Date(birthday);
    if (Number.isNaN(d.getTime())) return 24;
    const now = new Date();
    let age = now.getFullYear() - d.getFullYear();
    const m = now.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age -= 1;
    return Math.max(18, Math.min(99, age));
}

function normalizeGenderToken(val, genderLookup) {
    if (!val) return '';
    const key = String(val).trim().toLowerCase();
    const matched = genderLookup.get(key);
    return matched ? matched.name.toLowerCase() : key;
}

function buildGenderLookup(genderDocs) {
    const map = new Map();
    for (const g of genderDocs || []) {
        const entry = { id: String(g._id), name: String(g.name || '') };
        map.set(entry.id.toLowerCase(), entry);
        if (entry.name) map.set(entry.name.toLowerCase(), entry);
    }
    return map;
}

function buildInterestMap(interestDocs) {
    const map = new Map();
    for (const it of interestDocs || []) {
        const entry = {
            interest_id: String(it._id),
            icon: it.image || it.icon || '✨',
            title: String(it.name || ''),
        };
        map.set(entry.interest_id, entry);
        if (entry.title) map.set(entry.title.toLowerCase(), entry);
    }
    return map;
}

function buildDatingCard(u, dp, opts = {}) {
    const su = toSngineUser(u);
    const photos = dp && Array.isArray(dp.photos) && dp.photos.length
        ? dp.photos.map((p) => (typeof p === 'string' ? p : p.url)).filter(Boolean)
        : [su.user_picture];
    const age = resolveAge(u.birthday);
    const interestMap = opts.interestMap || new Map();
    const myInterestSet = opts.myInterestSet || new Set();
    const rawInterests = (dp && Array.isArray(dp.interests)) ? dp.interests : [];
    const interests = rawInterests.map((item) => {
        const key = String(item);
        const meta = interestMap.get(key) || interestMap.get(key.toLowerCase());
        const isShared = myInterestSet.has(key) || (meta ? (myInterestSet.has(meta.interest_id) || myInterestSet.has(meta.title.toLowerCase())) : false);
        return {
            interest_id: meta ? meta.interest_id : key,
            icon: meta ? meta.icon : '✨',
            title: meta ? meta.title : key,
            shared: isShared,
        };
    });
    const sharedCount = interests.filter((i) => i.shared).length;
    const matchScore = Math.min(99, Math.max(62, 68 + sharedCount * 8));
    const genderLookup = opts.genderLookup || new Map();
    const genderRaw = (dp && dp.gender) || u.gender || '';
    const genderEntry = genderLookup.get(String(genderRaw).toLowerCase());

    return {
        ...su,
        id: su.user_id,
        user_id: su.user_id,
        user_name: su.user_name,
        name: su.user_firstname || su.name,
        fullname: su.name,
        user_fullname: su.name,
        user_firstname: su.user_firstname || su.name,
        picture: photos[0] || su.user_picture,
        photo: photos[0] || su.user_picture,
        user_picture: photos[0] || su.user_picture,
        verified: Boolean(su.user_verified),
        user_verified: Boolean(su.user_verified),
        online: Boolean(su.user_is_online),
        age: dp && dp.hideAge ? null : age,
        hide_age: Boolean(dp && dp.hideAge),
        _ageNumeric: age,
        gender_id: genderEntry ? genderEntry.id : String(genderRaw),
        gender_name: genderEntry ? genderEntry.name : String(genderRaw),
        bio: (dp && dp.bio) || u.bio || u.headline || '',
        city: (dp && dp.city) || u.location || '',
        country: (dp && dp.country) || '',
        distance: dp && dp.hideDistance ? null : 12,
        match: matchScore,
        shared: sharedCount,
        photos,
        interests,
        time: opts.matchTime || (dp && dp.updatedAt ? new Date(dp.updatedAt).toISOString() : new Date().toISOString()),
    };
}

function matchesDatingFilters(card, filters, genderLookup, interestMap) {
    if (!card) return false;
    const age = Number(card._ageNumeric || card.age || 24);
    const minAge = Number(filters.min_age || 18);
    const maxAge = Number(filters.max_age || 99);
    if (age < minAge || age > maxAge) return false;

    // Gender filter (explicit browse filter OR profile show_genders[] preference)
    const allowedGenders = Array.isArray(filters.genders) && filters.genders.length
        ? filters.genders.map((g) => normalizeGenderToken(g, genderLookup)).filter(Boolean)
        : (filters.gender ? [normalizeGenderToken(filters.gender, genderLookup)].filter(Boolean) : []);
    if (allowedGenders.length > 0) {
        const cardGenderToken = normalizeGenderToken(card.gender_name || card.gender_id, genderLookup);
        if (cardGenderToken && !allowedGenders.includes(cardGenderToken)) return false;
    }

    // City filter (case-insensitive substring)
    const cityFilter = String(filters.city || '').trim().toLowerCase();
    if (cityFilter) {
        const cardCity = String(card.city || '').toLowerCase();
        const cardCountry = String(card.country || '').toLowerCase();
        if (!cardCity.includes(cityFilter) && !cardCountry.includes(cityFilter)) return false;
    }

    // Interest filter
    const interestFilter = String(filters.interest || '').trim();
    if (interestFilter) {
        const targetMeta = interestMap.get(interestFilter) || interestMap.get(interestFilter.toLowerCase());
        const targetId = targetMeta ? targetMeta.interest_id : interestFilter;
        const targetTitle = targetMeta ? targetMeta.title.toLowerCase() : interestFilter.toLowerCase();
        const hasMatch = (card.interests || []).some((it) =>
            String(it.interest_id) === String(targetId) ||
            String(it.title || '').toLowerCase() === targetTitle
        );
        if (!hasMatch) return false;
    }

    return true;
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

            if (doAct === 'photo_add') {
                const source = String(body.source || '').trim();
                if (!source) {
                    return res.json({ error: true, message: 'Please upload a valid photo.' });
                }
                const existing = await DatingProfile.findOne({ userId: viewer._id }).select('photos').lean();
                const nextOrder = existing && Array.isArray(existing.photos) ? existing.photos.length : 0;
                const dp = await DatingProfile.findOneAndUpdate(
                    { userId: viewer._id },
                    { $push: { photos: { url: source, order: nextOrder } } },
                    { upsert: true, returnDocument: 'after' }
                );
                const mappedPhotos = (dp.photos || []).map((p) => ({
                    photo_id: String(p._id),
                    url: p.url,
                    status: 'approved',
                }));
                const last = mappedPhotos[mappedPhotos.length - 1];
                const photosHtml = res.renderNovaHtml('__dating_photos.tpl', { dating_photos: mappedPhotos });
                const resp = { ok: true, id: last ? last.photo_id : '', source, photos: photosHtml };
                // Exact Sngine v5.1 flow: first approved photo opens Discover
                if (mappedPhotos.length === 1) {
                    resp.callback = 'window.location = "/dating";';
                }
                return res.json(resp);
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
                const ids = normalizeArrayInput(body.ids || body['ids[]']);
                if (ids.length > 0) {
                    const dp = await DatingProfile.findOne({ userId: viewer._id });
                    if (dp && Array.isArray(dp.photos) && dp.photos.length > 0) {
                        const byId = new Map(dp.photos.map((p) => [String(p._id), p]));
                        const reordered = [];
                        for (const id of ids) {
                            if (byId.has(id)) {
                                const ph = byId.get(id);
                                ph.order = reordered.length;
                                reordered.push(ph);
                                byId.delete(id);
                            }
                        }
                        for (const leftover of byId.values()) {
                            leftover.order = reordered.length;
                            reordered.push(leftover);
                        }
                        dp.photos = reordered;
                        await dp.save();
                    }
                }
                return res.json({ ok: true });
            }

            if (doAct === 'status') {
                const isActive = body.status !== 'paused' && body.status !== 'off' && body.status !== 'suspended';
                await DatingProfile.findOneAndUpdate(
                    { userId: viewer._id },
                    { $set: { active: isActive, status: isActive ? 'active' : 'paused' } },
                    { upsert: true }
                );
                return res.json({ ok: true, callback: 'window.location.reload();' });
            }

            if (doAct === 'delete') {
                await DatingProfile.deleteOne({ userId: viewer._id });
                return res.json({ callback: 'window.location = "/dating";' });
            }

            // do === 'save' (onboarding create OR profile update)
            const existingProfile = await DatingProfile.findOne({ userId: viewer._id }).lean();
            const isNewJoin = !existingProfile;

            // Validate birthdate on initial onboarding
            if (isNewJoin && body.birthdate) {
                const bd = new Date(body.birthdate);
                if (Number.isNaN(bd.getTime())) {
                    return res.json({ error: true, message: 'Please enter a valid birthdate.' });
                }
                const userAge = resolveAge(bd);
                if (userAge < 18) {
                    return res.json({ error: true, message: 'You must be at least 18 years old to join dating.' });
                }
                await User.updateOne({ _id: viewer._id }, { $set: { birthday: bd } }).catch(() => {});
            }

            const minAge = Math.max(18, Math.min(99, Number(body.min_age || 18)));
            const maxAge = Math.max(minAge, Math.min(99, Number(body.max_age || 99)));
            const maxDistanceKm = Math.max(1, Math.min(2000, Number(body.max_distance || 100)));

            const interestsRaw = body.interests !== undefined ? body.interests : body['interests[]'];
            const interests = interestsRaw !== undefined ? normalizeArrayInput(interestsRaw) : undefined;

            const showGendersRaw = body.show_genders !== undefined ? body.show_genders : body['show_genders[]'];
            const showGenders = normalizeArrayInput(showGendersRaw);

            let countryId = String(body.country || '').trim();
            let countryName = existingProfile?.country || 'Nigeria';
            if (countryId && countryId !== '0') {
                if (isOid(countryId)) {
                    const cDoc = await SystemCatalog.findById(countryId).select('name').lean();
                    if (cDoc && cDoc.name) countryName = cDoc.name;
                } else {
                    countryName = countryId;
                }
            } else if (countryId === '0') {
                countryId = '';
            }

            const setFields = {
                bio: String(body.bio || body.about || '').trim().slice(0, 500),
                gender: String(body.gender || viewer.gender || '').trim(),
                showGenders,
                lookingFor: showGenders.length === 1 ? showGenders[0] : (showGenders.length === 0 ? 'all' : showGenders.join(',')),
                minAge,
                maxAge,
                maxDistanceKm,
                city: String(body.city || viewer.location || 'Lagos').trim().slice(0, 100),
                country: countryName,
                countryId,
                hideFromFriends: parseBoolFlag(body.hide_from_friends),
                hideAge: parseBoolFlag(body.hide_age),
                hideDistance: parseBoolFlag(body.hide_distance),
                incognito: parseBoolFlag(body.incognito),
                active: existingProfile ? existingProfile.active !== false : true,
                status: existingProfile?.status || 'active',
            };
            if (interests !== undefined) {
                setFields.interests = interests;
            }

            await DatingProfile.findOneAndUpdate(
                { userId: viewer._id },
                { $set: setFields },
                { upsert: true, returnDocument: 'after' }
            );

            // Sync gender/city to user if empty
            const userPatch = {};
            if (!viewer.gender && setFields.gender) userPatch.gender = setFields.gender;
            if (!viewer.location && setFields.city) userPatch.location = setFields.city;
            if (Object.keys(userPatch).length) {
                await User.updateOne({ _id: viewer._id }, { $set: userPatch }).catch(() => {});
            }

            if (isNewJoin) {
                return res.json({
                    success: true,
                    message: 'Dating profile created! Now add your first photo.',
                    callback: 'window.location = "/dating/profile";',
                });
            }
            return res.json({
                success: true,
                message: 'Your dating profile has been updated',
            });
        }

        if (action === 'swipe') {
            const doAct = String(body.do || 'swipe');

            if (doAct === 'message') {
                const targetId = String(body.id || '');
                const html = res.renderNovaHtml('ajax.dating.message.tpl', { id: targetId });
                return res.json({ template: html, callback: 'modal_content(response.template, true);' });
            }

            if (doAct === 'deck') {
                const excludeRaw = body.exclude || body['exclude[]'] || [];
                const excludeIds = new Set((Array.isArray(excludeRaw) ? excludeRaw : [excludeRaw]).filter(isOid).map(String));
                excludeIds.add(String(viewer._id));

                const [myDp, genderDocs, interestDocs] = await Promise.all([
                    DatingProfile.findOne({ userId: viewer._id }).lean(),
                    SystemCatalog.find({ catalogType: 'gender', enabled: { $ne: false } }).lean(),
                    SystemCatalog.find({ catalogType: 'dating_interest', enabled: { $ne: false } }).lean(),
                ]);
                for (const sw of (myDp?.swipes || [])) {
                    if (sw.targetUserId) excludeIds.add(String(sw.targetUserId));
                }
                if (myDp?.hideFromFriends) {
                    const conns = await Connection.find({
                        status: 'accepted',
                        $or: [{ requesterId: viewer._id }, { recipientId: viewer._id }],
                    }).select('requesterId recipientId').lean();
                    for (const c of conns) {
                        const fid = String(c.requesterId) === String(viewer._id) ? String(c.recipientId) : String(c.requesterId);
                        excludeIds.add(fid);
                    }
                }

                const genderLookup = buildGenderLookup(genderDocs);
                const interestMap = buildInterestMap(interestDocs);
                const myInterestSet = new Set((myDp?.interests || []).map((x) => String(x)));
                const myInterestLower = new Set((myDp?.interests || []).map((x) => String(x).toLowerCase()));
                const mergedMyInterests = new Set([...myInterestSet, ...myInterestLower]);

                const candidateDps = await DatingProfile.find({
                    active: true,
                    status: { $ne: 'suspended' },
                    userId: { $nin: [...excludeIds] },
                })
                    .populate('userId', 'firstName lastName username avatarUrl location headline bio birthday gender isVerifiedBadge lastActiveAt status')
                    .limit(40)
                    .lean();

                const deckFilters = {
                    genders: myDp?.showGenders || [],
                    min_age: myDp?.minAge || 18,
                    max_age: myDp?.maxAge || 99,
                };

                const cardsList = candidateDps
                    .filter((d) => d.userId && d.userId.status !== 'banned')
                    .map((d) => buildDatingCard(d.userId, d, { genderLookup, interestMap, myInterestSet: mergedMyInterests }))
                    .filter((card) => matchesDatingFilters(card, deckFilters, genderLookup, interestMap))
                    .slice(0, 10);

                const html = cardsList.length ? res.renderNovaHtml('ajax.dating.cards.tpl', { cards: cardsList }) : '';
                return res.json({ cards: html, exhausted: cardsList.length < 10 });
            }

            if (doAct === 'rewind') {
                const me = await DatingProfile.findOne({ userId: viewer._id });
                let cardHtml = '';
                if (me && Array.isArray(me.swipes) && me.swipes.length > 0) {
                    const lastSwipe = me.swipes.pop();
                    await me.save();
                    if (lastSwipe && lastSwipe.targetUserId && isOid(lastSwipe.targetUserId)) {
                        const [uDoc, dpDoc, genderDocs, interestDocs] = await Promise.all([
                            User.findById(lastSwipe.targetUserId).lean(),
                            DatingProfile.findOne({ userId: lastSwipe.targetUserId }).lean(),
                            SystemCatalog.find({ catalogType: 'gender', enabled: { $ne: false } }).lean(),
                            SystemCatalog.find({ catalogType: 'dating_interest', enabled: { $ne: false } }).lean(),
                        ]);
                        if (uDoc) {
                            const card = buildDatingCard(uDoc, dpDoc, {
                                genderLookup: buildGenderLookup(genderDocs),
                                interestMap: buildInterestMap(interestDocs),
                            });
                            cardHtml = res.renderNovaHtml('ajax.dating.cards.tpl', { cards: [card] });
                        }
                    }
                }
                return res.json({
                    ok: true,
                    cards: cardHtml,
                    balance: { super_likes: me ? (me.superLikesCount ?? 5) : 5, swipes_left: 50 },
                });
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
                    const other = await DatingProfile.findOne({
                        userId: targetId,
                        'swipes.targetUserId': viewer._id,
                        'swipes.action': { $in: ['like', 'superlike'] },
                    });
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
            const item = String(body.do || body.item || 'super_like').toLowerCase();
            const cost = Math.max(100, Number(body.amount || 500));
            const debitUser = await User.findOneAndUpdate(
                { _id: viewer._id, walletBalance: { $gte: cost } },
                { $inc: { walletBalance: -cost } },
                { returnDocument: 'after' }
            );
            if (!debitUser) {
                return res.json({
                    error: true,
                    message: 'Insufficient wallet balance. Please fund your wallet via Paystack or Bank Transfer first.',
                });
            }
            const { WalletTransaction } = require('../../models');
            await WalletTransaction.create({
                userId: viewer._id,
                nodeType: 'dating',
                type: 'out',
                amount: cost,
                gateway: 'wallet',
                status: 'completed',
                note: `Dating perk purchase (${item})`,
            }).catch(() => {});
            const incObj = item.includes('boost') ? {} : { superLikesCount: 5 };
            const setObj = item.includes('boost') ? { boostExpiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000) } : {};
            await DatingProfile.findOneAndUpdate(
                { userId: viewer._id },
                {
                    ...(Object.keys(incObj).length ? { $inc: incObj } : {}),
                    ...(Object.keys(setObj).length ? { $set: setObj } : {}),
                    $push: { purchases: { itemType: item, amount: cost } },
                },
                { upsert: true }
            );
            return res.json({ success: true, message: 'Dating perk activated and wallet debited!' });
        }

        return res.json({ ok: true });
    } catch (err) {
        return res.json({ error: true, message: err.message || 'Dating action failed.' });
    }
}

module.exports = {
    handleDatingAjax,
    buildDatingCard,
    buildGenderLookup,
    buildInterestMap,
    matchesDatingFilters,
    resolveAge,
};
