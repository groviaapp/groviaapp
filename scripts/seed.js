const bcrypt = require('bcryptjs');
const { connectDB, disconnectDB } = require('../config/db');
const { ensureRoleDefinitionsSeeded } = require('../services/adminService');
const { syncAllUsersFollowFounder } = require('../services/authService');
const {
    User,
    Connection,
    Follow,
    Post,
    Comment,
    Story,
    Album,
    Group,
    GroupMember,
    Page,
    Event,
    EventRsvp,
    Conversation,
    Message,
    Notification,
    BlogPost,
    HelpArticle,
    Report,
    AdCampaign,
    PlatformConfig,
} = require('../models');

async function seed({ disconnectAfter = true } = {}) {
    const ok = await connectDB();
    if (!ok) {
        console.error('[Seed] Cannot seed without MONGODB_URI in .env');
        if (disconnectAfter) process.exit(1);
        return false;
    }

    await ensureRoleDefinitionsSeeded();

    const existingUsers = await User.countDocuments({});
    if (existingUsers > 0) {
        // Ensure admin credentials & demo @mygrovia.com emails + emailVerified stay in sync on existing DBs
        const legacyAdmin = await User.findOne({ $or: [{ email: 'admin@social.local' }, { email: 'admin@babagang.app' }, { username: 'olaitanemmanuel' }] });
        if (legacyAdmin) {
            const adminHash = await bcrypt.hash('megamisAma@#', 12);
            await User.updateOne(
                { _id: legacyAdmin._id },
                {
                    $set: {
                        email: 'admin@mygrovia.com',
                        emailVerified: true,
                        emailVerifiedAt: new Date(),
                        passwordHash: adminHash,
                        role: 'super_admin',
                        isFounder: true,
                        isTrusted: true,
                        spamStatus: 'trusted',
                        isVerifiedBadge: true,
                        planTier: 'pro',
                        country: 'Nigeria',
                        'geo.country': 'Nigeria',
                        userStarted: true,
                    },
                }
            );
        }
        await User.updateMany({ emailVerified: { $ne: true } }, { $set: { emailVerified: true, emailVerifiedAt: new Date() } });
        await User.updateMany({ $or: [{ country: { $exists: false } }, { country: '' }] }, { $set: { country: 'Nigeria', 'geo.country': 'Nigeria' } });
        await syncAllUsersFollowFounder().catch(() => {});
        console.log(`[Seed] Database already contains ${existingUsers} users. Skipping duplicate seed.`);
        if (disconnectAfter) await disconnectDB();
        return true;
    }

    const adminPasswordHash = await bcrypt.hash('megamisAma@#', 12);
    const passwordHash = await bcrypt.hash('Social@1234', 12);

    const [sam, lori, frances, judy, amanda] = await User.create([
        {
            firstName: 'Olaitan Emmanuel', lastName: 'Adewale', username: 'olaitanemmanuel', email: 'admin@mygrovia.com',
            emailVerified: true, emailVerifiedAt: new Date(),
            passwordHash: adminPasswordHash, role: 'super_admin', isFounder: true, isTrusted: true, spamStatus: 'trusted', isVerifiedBadge: true, planTier: 'pro',
            userStarted: true, country: 'Nigeria', geo: { country: 'Nigeria', city: 'Lagos', label: 'Lagos, Nigeria' },
            headline: 'Founder at Grovia', designation: 'Founder', location: 'Lagos, Nigeria',
            bio: "Building a smarter, faster, and more connected community across Africa and the diaspora.",
            avatarUrl: '/images/avatar/placeholder.jpg', coverUrl: '/images/bg/05.jpg',
            birthday: new Date(1994, 7, 29), relationshipStatus: 'Single',
            privacyPrefs: {
                hideBirthday: true,
                allowTeamAdd: true,
                searchEngineIndexing: true,
                searchByEmail: false,
                saveSearchHistory: true,
                autoplayVideos: true,
            },
            workplaces: [
                { company: 'Grovia', title: 'Founder', startDate: 'Jan 2024', endDate: 'Present', isCurrent: true },
                { company: 'Lagos Digital Labs', title: 'Lead Software Architect', startDate: 'May 2018', endDate: 'Dec 2023', isCurrent: false },
            ],
            educations: [
                { school: 'University of Lagos', degree: 'B.Sc.', fieldOfStudy: 'Computer Science', startYear: '2012', endYear: '2016' },
            ],
            postsCount: 2, followersCount: 4, followingCount: 2, connectionsCount: 2,
        },
        {
            firstName: 'Adaeze', lastName: 'Nwosu', username: 'adaezenwosu', email: 'adaeze@mygrovia.com',
            emailVerified: true, emailVerifiedAt: new Date(),
            passwordHash, role: 'moderator', isTrusted: true, spamStatus: 'trusted', isVerifiedBadge: true, planTier: 'pro',
            userStarted: true, country: 'Nigeria', geo: { country: 'Nigeria', city: 'Lagos', label: 'Lagos, Nigeria' },
            headline: 'Full Stack Engineer at Grovia', designation: 'Senior Product Engineer', location: 'Victoria Island, Lagos, Nigeria',
            bio: 'Building resilient fintech, community platforms, and creator workflows out of Lagos.',
            avatarUrl: '/images/avatar/member-1.jpg', coverUrl: '/images/bg/01.jpg',
            birthday: new Date(1993, new Date().getMonth(), new Date().getDate()),
            workplaces: [
                {
                    company: 'Grovia',
                    title: 'Senior Product Engineer',
                    startDate: `${new Date().toLocaleString('en-US', { month: 'short' })} ${new Date().getFullYear() - 3}`,
                    endDate: 'Present',
                    isCurrent: true,
                },
            ],
            postsCount: 1, followersCount: 2, connectionsCount: 1,
        },
        {
            firstName: 'Tunde', lastName: 'Bakare', username: 'tundebakare', email: 'tunde@mygrovia.com',
            emailVerified: true, emailVerifiedAt: new Date(),
            passwordHash, role: 'editor', isTrusted: true, spamStatus: 'trusted', isVerifiedBadge: true,
            userStarted: true, country: 'Nigeria', geo: { country: 'Nigeria', city: 'Abuja', label: 'Abuja, Nigeria' },
            headline: 'Community Editor at Grovia Media', designation: 'Community Editor', location: 'Wuse II, Abuja, Nigeria',
            bio: 'Spotlighting African creators, tech builders, culture, and community conversations.',
            avatarUrl: '/images/avatar/member-2.jpg', coverUrl: '/images/bg/02.jpg',
            birthday: new Date(1995, new Date(Date.now() + 4 * 86400000).getMonth(), new Date(Date.now() + 4 * 86400000).getDate()),
            workplaces: [
                {
                    company: 'Grovia Media',
                    title: 'Lead Content Strategist',
                    startDate: `${new Date().toLocaleString('en-US', { month: 'short' })} ${new Date().getFullYear() - 5}`,
                    endDate: 'Present',
                    isCurrent: true,
                },
            ],
            postsCount: 1, followersCount: 1, followingCount: 1, connectionsCount: 1,
        },
        {
            firstName: 'Chidinma', lastName: 'Okafor', username: 'chidinmaokafor', email: 'chidinma@mygrovia.com',
            emailVerified: true, emailVerifiedAt: new Date(),
            passwordHash, role: 'user',
            headline: 'Broadcast Journalist & Host', designation: 'News Anchor', location: 'Osu, Accra, Ghana',
            bio: 'Sharing stories on startups, creative media, and pan-African innovation from Accra & Lagos.',
            avatarUrl: '/images/avatar/member-3.jpg',
            birthday: new Date(1994, new Date(Date.now() + 9 * 86400000).getMonth(), new Date(Date.now() + 9 * 86400000).getDate()),
            workplaces: [
                {
                    company: 'Pan-Africa Broadcast Studio',
                    title: 'News Anchor',
                    startDate: `${new Date(Date.now() + 5 * 86400000).toLocaleString('en-US', { month: 'short' })} ${new Date().getFullYear() - 2}`,
                    endDate: 'Present',
                    isCurrent: true,
                },
            ],
            followersCount: 1,
        },
        {
            firstName: 'Kofi', lastName: 'Mensah', username: 'kofimensah', email: 'kofi@mygrovia.com',
            emailVerified: true, emailVerifiedAt: new Date(),
            passwordHash, role: 'user',
            headline: 'Product Designer | Visual Lead', designation: 'Product Designer', location: 'Westlands, Nairobi, Kenya',
            bio: 'Designing human-centered digital products, dark-mode interfaces, and vibrant community experiences.',
            avatarUrl: '/images/avatar/member-4.jpg',
            birthday: new Date(1996, new Date().getMonth(), new Date().getDate()),
            workplaces: [
                {
                    company: 'Savannah Design Studio',
                    title: 'Product Designer',
                    startDate: `${new Date(Date.now() + 12 * 86400000).toLocaleString('en-US', { month: 'short' })} ${new Date().getFullYear() - 4}`,
                    endDate: 'Present',
                    isCurrent: true,
                },
            ],
        },
    ]);

    await Connection.create([
        { requesterId: sam._id, recipientId: lori._id, status: 'accepted' },
        { requesterId: sam._id, recipientId: frances._id, status: 'accepted' },
        { requesterId: frances._id, recipientId: judy._id, status: 'accepted' },
        { requesterId: lori._id, recipientId: amanda._id, status: 'accepted' },
        { requesterId: judy._id, recipientId: sam._id, status: 'pending' },
    ]);

    await Follow.create([
        { followerId: sam._id, targetType: 'user', targetId: lori._id },
        { followerId: sam._id, targetType: 'user', targetId: frances._id },
        { followerId: frances._id, targetType: 'user', targetId: judy._id },
    ]);
    await syncAllUsersFollowFounder();

    const group = await Group.create({
        name: 'Apple Education',
        slug: 'apple-education',
        description: 'Community for educators and developers building learning experiences.',
        avatarUrl: '/images/logo/13.svg',
        privacy: 'public',
        category: 'Education',
        location: 'Global',
        isVerified: true,
        creatorId: sam._id,
        membersCount: 3,
        postsCount: 1,
    });
    const extraGroups = await Group.create([
        {
            name: 'Lagos Tech Founders',
            slug: 'lagos-tech-founders',
            description: 'Product builders, startup operators, and software architects across Lagos, Nigeria.',
            avatarUrl: '/images/logo/08.svg',
            coverUrl: '/images/bg/02.jpg',
            privacy: 'private',
            category: 'Technology',
            location: 'Lagos, Nigeria',
            isVerified: true,
            creatorId: sam._id,
            membersCount: 2,
            postsCount: 1,
        },
        {
            name: 'All in the Mind',
            slug: 'all-in-the-mind',
            description: 'Designers and engineers exploring mindful productivity and modern digital craftsmanship.',
            avatarUrl: '/images/logo/12.svg',
            coverUrl: '/images/bg/03.jpg',
            privacy: 'public',
            category: 'Design & UI',
            location: 'Remote',
            isVerified: false,
            creatorId: lori._id,
            membersCount: 2,
            postsCount: 0,
        },
    ]);
    await GroupMember.create([
        { groupId: group._id, userId: sam._id, role: 'owner', status: 'active' },
        { groupId: group._id, userId: lori._id, role: 'moderator', status: 'active' },
        { groupId: group._id, userId: frances._id, role: 'member', status: 'active' },
        { groupId: extraGroups[0]._id, userId: sam._id, role: 'owner', status: 'active' },
        { groupId: extraGroups[0]._id, userId: lori._id, role: 'member', status: 'active' },
        { groupId: extraGroups[1]._id, userId: lori._id, role: 'owner', status: 'active' },
        { groupId: extraGroups[1]._id, userId: amanda._id, role: 'member', status: 'active' },
    ]);

    const page = await Page.create({
        ownerId: sam._id,
        roles: [{ userId: sam._id, role: 'owner' }],
        pageName: 'Grovia Engineering',
        slug: 'babagang-engineering',
        displayName: 'Grovia Engineering',
        email: 'engineering@mygrovia.com',
        category: 'Technology',
        about: 'Building full-stack web apps, fast cloud media pipelines, and community tools.',
        isVerified: true,
        followersCount: 120,
    });

    await Page.insertMany([
        {
            ownerId: lori._id,
            roles: [{ userId: lori._id, role: 'owner' }],
            pageName: 'Design Weekly Africa',
            slug: 'design-weekly',
            displayName: 'Design Weekly Africa',
            email: 'hello@mygrovia.com',
            category: 'Design & UI',
            about: 'Curated UI/UX inspiration and product craft.',
            avatarUrl: '/images/logo/12.svg',
            isVerified: true,
            followersCount: 84,
        },
        {
            ownerId: frances._id,
            roles: [{ userId: frances._id, role: 'owner' }],
            pageName: 'Cloud Builders',
            slug: 'cloud-builders',
            displayName: 'Cloud Builders',
            email: 'builders@mygrovia.com',
            category: 'Cloud & Edge',
            about: 'Edge compute, cloud media storage, and global real-time apps.',
            avatarUrl: '/images/logo/08.svg',
            isVerified: true,
            followersCount: 215,
        },
    ]);

    await User.updateOne(
        { _id: sam._id },
        { $set: { interests: [page._id] } }
    );

    const nowFeed = Date.now();
    const [post1, post2] = await Post.create([
        {
            authorId: lori._id,
            type: 'photo',
            content: "I'm thrilled to share that I've completed a graduate certificate course in project management with the president's honor roll.",
            media: [{ url: '/images/post/3by2/01.jpg', thumbUrl: '/images/post/3by2/01.jpg', mimeType: 'image/jpeg' }],
            likesCount: 56,
            commentsCount: 6,
            sharesCount: 3,
            audience: 'public',
            category: 'trending',
            createdAt: new Date(nowFeed - 10 * 60 * 1000),
        },
        {
            authorId: frances._id,
            type: 'poll',
            content: 'How do you protect your team against cyber-crime?',
            poll: {
                question: 'Choose your primary security strategy:',
                options: [
                    { text: 'Cybersecurity insurance coverage', votesCount: 18 },
                    { text: 'Dedicated security engineering team', votesCount: 42 },
                    { text: 'Regular security training', votesCount: 31 },
                    { text: 'Third-party vendor audits', votesCount: 11 },
                ],
                expiresAt: new Date(Date.now() + 7 * 86400000),
            },
            likesCount: 24,
            audience: 'public',
            category: 'news',
            createdAt: new Date(nowFeed - 30 * 60 * 1000),
        },
        {
            authorId: sam._id,
            type: 'video',
            title: 'What is it like building real-time social apps?',
            content: 'Fast streaming media, live notifications, and instant community messaging.',
            media: [{ url: '/images/videos/video-feed.mp4', mimeType: 'video/mp4' }],
            likesCount: 42,
            viewsCount: 1240,
            audience: 'public',
            createdAt: new Date(nowFeed - 60 * 60 * 1000),
        },
        {
            authorId: sam._id,
            groupId: group._id,
            type: 'text',
            content: 'Welcome everyone to Apple Education! Share your latest projects and resources here.',
            audience: 'public',
            createdAt: new Date(nowFeed - 2 * 60 * 60 * 1000),
        },
        {
            authorId: sam._id,
            pageId: page._id,
            type: 'text',
            content: 'Official release notes from Grovia Engineering: faster media uploads, live polls, and improved community pages.',
            audience: 'public',
            category: 'news',
            createdAt: new Date(nowFeed - 2.5 * 60 * 60 * 1000),
        },
        {
            authorId: judy._id,
            type: 'photo',
            content: 'Behind the scenes preparing tonight’s live broadcast from the downtown studio.',
            media: [{ url: '/images/post/4by3/01.jpg', thumbUrl: '/images/post/4by3/01.jpg', mimeType: 'image/jpeg' }],
            likesCount: 34,
            commentsCount: 2,
            sharesCount: 4,
            audience: 'public',
            category: 'news',
            createdAt: new Date(nowFeed - 3 * 60 * 60 * 1000),
        },
        {
            authorId: amanda._id,
            type: 'photo',
            content: 'Sketching out new dark-mode contrast tokens and accessible focus rings for mobile web.',
            media: [{ url: '/images/post/4by3/02.jpg', thumbUrl: '/images/post/4by3/02.jpg', mimeType: 'image/jpeg' }],
            likesCount: 29,
            sharesCount: 2,
            audience: 'public',
            category: 'trending',
            createdAt: new Date(nowFeed - 4 * 60 * 60 * 1000),
        },
        {
            authorId: lori._id,
            type: 'text',
            content: 'Weekend championship qualifiers were electric — what a comeback in the final quarter!',
            likesCount: 19,
            audience: 'public',
            category: 'sports',
            createdAt: new Date(nowFeed - 5 * 60 * 60 * 1000),
        },
        {
            authorId: frances._id,
            type: 'photo',
            content: 'Minimalist workspace setup check-in. Clean desk, fast builds, zero distractions.',
            media: [{ url: '/images/post/4by3/03.jpg', thumbUrl: '/images/post/4by3/03.jpg', mimeType: 'image/jpeg' }],
            likesCount: 47,
            audience: 'public',
            category: 'trending',
            createdAt: new Date(nowFeed - 6 * 60 * 60 * 1000),
        },
        {
            authorId: sam._id,
            type: 'photo',
            content: 'Shipping edge caching + direct cloud media uploads dropped feed image latency dramatically.',
            media: [{ url: '/images/post/4by3/04.jpg', thumbUrl: '/images/post/4by3/04.jpg', mimeType: 'image/jpeg' }],
            likesCount: 38,
            audience: 'public',
            category: 'news',
            createdAt: new Date(nowFeed - 7 * 60 * 60 * 1000),
        },
        {
            authorId: judy._id,
            type: 'text',
            content: 'Top 5 productivity habits our community readers shared with us this week.',
            likesCount: 21,
            audience: 'public',
            category: 'trending',
            createdAt: new Date(nowFeed - 8 * 60 * 60 * 1000),
        },
        {
            authorId: amanda._id,
            type: 'photo',
            content: 'Sunset espresso walk after wrapping sprint reviews with the engineering crew.',
            media: [{ url: '/images/post/4by3/05.jpg', thumbUrl: '/images/post/4by3/05.jpg', mimeType: 'image/jpeg' }],
            likesCount: 51,
            audience: 'public',
            createdAt: new Date(nowFeed - 9 * 60 * 60 * 1000),
        },
    ]);

    const c1 = await Comment.create({
        targetType: 'post',
        targetId: post1._id,
        authorId: frances._id,
        content: 'Huge congratulations Adaeze! Well deserved.',
        createdAt: new Date(nowFeed - 9 * 60 * 1000),
    });
    await Comment.create([
        {
            targetType: 'post',
            targetId: post1._id,
            authorId: sam._id,
            content: 'Awesome milestone — excited to see what project you lead next!',
            createdAt: new Date(nowFeed - 8 * 60 * 1000),
        },
        {
            targetType: 'post',
            targetId: post1._id,
            authorId: judy._id,
            content: 'President honor roll is seriously impressive, congrats!',
            createdAt: new Date(nowFeed - 7 * 60 * 1000),
        },
        {
            targetType: 'post',
            targetId: post1._id,
            authorId: amanda._id,
            content: 'So proud of your hard work this semester!',
            createdAt: new Date(nowFeed - 6 * 60 * 1000),
        },
        {
            targetType: 'post',
            targetId: post1._id,
            authorId: sam._id,
            content: 'Celebration coffee is on the team this Friday!',
            createdAt: new Date(nowFeed - 5 * 60 * 1000),
        },
        {
            targetType: 'post',
            targetId: post1._id,
            authorId: lori._id,
            parentCommentId: c1._id,
            content: 'Thank you so much Tunde! Appreciate the support.',
            createdAt: new Date(nowFeed - 4 * 60 * 1000),
        },
    ]);

    const nowMs = Date.now();
    await Story.create([
        {
            authorId: judy._id,
            items: [
                {
                    type: 'photo',
                    url: '/images/albums/01.jpg',
                    previewUrl: '/images/albums/01.jpg',
                    durationSec: 5,
                    link: '/u/chidinmaokafor',
                    linkText: 'View Profile',
                    createdAt: new Date(nowMs - 45 * 60 * 1000),
                },
                {
                    type: 'photo',
                    url: '/images/albums/02.jpg',
                    previewUrl: '/images/albums/02.jpg',
                    durationSec: 5,
                    createdAt: new Date(nowMs - 20 * 60 * 1000),
                },
            ],
        },
        {
            authorId: lori._id,
            items: [
                {
                    type: 'photo',
                    url: '/images/albums/03.jpg',
                    previewUrl: '/images/albums/03.jpg',
                    durationSec: 5,
                    link: '/groups',
                    linkText: 'Explore Groups',
                    createdAt: new Date(nowMs - 2 * 60 * 60 * 1000),
                },
            ],
        },
        {
            authorId: frances._id,
            items: [
                {
                    type: 'photo',
                    url: '/images/albums/04.jpg',
                    previewUrl: '/images/albums/04.jpg',
                    durationSec: 5,
                    seenByUserIds: [sam._id],
                    createdAt: new Date(nowMs - 4 * 60 * 60 * 1000),
                },
                {
                    type: 'photo',
                    url: '/images/albums/05.jpg',
                    previewUrl: '/images/albums/05.jpg',
                    durationSec: 5,
                    createdAt: new Date(nowMs - 30 * 60 * 1000),
                },
            ],
        },
        {
            authorId: amanda._id,
            items: [
                {
                    type: 'photo',
                    url: '/images/albums/06.jpg',
                    previewUrl: '/images/albums/06.jpg',
                    durationSec: 5,
                    link: '/u/kofimensah',
                    linkText: 'Follow Kofi',
                    createdAt: new Date(nowMs - 15 * 60 * 1000),
                },
            ],
        },
        {
            authorId: sam._id,
            items: [
                {
                    type: 'photo',
                    url: '/images/post/4by3/01.jpg',
                    previewUrl: '/images/post/4by3/01.jpg',
                    durationSec: 5,
                    seenByUserIds: [lori._id, frances._id],
                    createdAt: new Date(nowMs - 60 * 60 * 1000),
                },
            ],
        },
    ]);

    await Album.create({
        ownerId: sam._id,
        title: 'Campus & Workspace Moments',
        audience: 'public',
        media: [
            { url: '/images/albums/01.jpg', thumbUrl: '/images/albums/01.jpg' },
            { url: '/images/albums/02.jpg', thumbUrl: '/images/albums/02.jpg' },
        ],
    });

    const fmtDateIso = (d) => new Date(d).toISOString().slice(0, 10);
    const seededEvents = await Event.create([
        {
            creatorId: sam._id,
            coHostIds: [lori._id],
            groupId: group._id,
            title: 'The Learning Conference 2026',
            slug: 'the-learning-conference-2026',
            description: 'I am thrilled to share that we are hosting The Learning Conference 2026. Expect hands-on engineering labs, architectural deep dives, and live Q&A with community builders across the globe.',
            startDate: fmtDateIso(nowMs + 2 * 86400000),
            startTime: '10:00 AM',
            startAt: new Date(nowMs + 2 * 86400000),
            durationText: '4hr',
            location: 'Landmark Centre, Victoria Island, Lagos',
            isOnline: false,
            category: 'Spa & Wellness',
            venueBadge: 'Hotel',
            eventTypeLabel: 'Public',
            entryFeeLabel: 'Paid',
            ticketPrice: '$49.00',
            organizerName: 'Grovia Events',
            coverUrl: '/images/events/01.jpg',
            goingCount: 4,
            interestedCount: 45,
            ratingAvg: 4.5,
            ratingCount: 132,
            stats: { visitors: 125, registered: 356, attendance: 350 },
            highlights: ['Interactive keynote sessions', 'Live design-system clinics', 'Networking lounge & Q&A'],
            schedule: [
                {
                    timeLabel: '10:00 AM - 11:30 AM',
                    title: 'Express Architecture & Real-Time Feeds',
                    description: 'Building resilient distributed feeds, real-time notifications, and low-latency media delivery.',
                    speakerName: 'Chukwuemeka Obi',
                    speakerRole: 'Principal Engineer',
                    speakerAvatar: '/images/avatar/member-4.jpg',
                },
                {
                    timeLabel: '12:00 PM - 01:30 PM',
                    title: 'UI Systems at Scale',
                    description: 'Building consistent dark/light token workflows and accessible Bootstrap components.',
                    speakerName: 'Adaeze Nwosu',
                    speakerRole: 'Senior Product Engineer',
                    speakerAvatar: '/images/avatar/member-1.jpg',
                },
                {
                    timeLabel: '02:00 PM - 03:30 PM',
                    title: 'Media Pipelines & Edge Delivery',
                    description: 'Optimizing streaming media, image transformations, and caching strategies.',
                    speakerName: 'Tunde Bakare',
                    speakerRole: 'Community Editor',
                    speakerAvatar: '/images/avatar/member-2.jpg',
                },
            ],
            faqs: [
                { question: 'How do I check in at the event venue?', answer: 'Present your RSVP confirmation QR or registered email at the main registration desk 30 minutes before kickoff.' },
                { question: 'Are session recordings available afterward?', answer: 'Yes, all registered and going attendees receive on-demand session replays within 24 hours.' },
                { question: 'Can I transfer or cancel my RSVP?', answer: 'You can switch between Going, Interested, or cancel directly from the event details page anytime.' },
            ],
            isFeatured: true,
        },
        {
            creatorId: lori._id,
            coHostIds: [frances._id],
            title: 'Bone Density & Design Summit',
            slug: 'bone-density-design-summit',
            description: 'Join practitioners and designers for a focused virtual symposium exploring accessible wellness technology and human-centered interfaces.',
            startDate: fmtDateIso(nowMs + 4 * 86400000),
            startTime: '02:00 PM',
            startAt: new Date(nowMs + 4 * 86400000),
            durationText: '2hr',
            location: 'Transcorp Hilton, Abuja, Nigeria',
            isOnline: true,
            category: 'Hotel',
            venueBadge: 'Online',
            eventTypeLabel: 'Online',
            entryFeeLabel: 'Free',
            ticketPrice: 'Free',
            organizerName: 'Adaeze Nwosu',
            coverUrl: '/images/events/02.jpg',
            goingCount: 3,
            interestedCount: 54,
            ratingAvg: 4.8,
            ratingCount: 89,
            stats: { visitors: 210, registered: 412, attendance: 390 },
            isFeatured: true,
        },
        {
            creatorId: frances._id,
            title: 'Comedy on the Green',
            slug: 'comedy-on-the-green',
            description: 'An open-air evening showcase featuring stand-up favorites, local food trucks, and community networking under the lights.',
            startDate: fmtDateIso(nowMs + 6 * 86400000),
            startTime: '07:30 PM',
            startAt: new Date(nowMs + 6 * 86400000),
            durationText: '3hr',
            location: 'Muri Okunola Park, Lagos, Nigeria',
            isOnline: false,
            category: 'Music & Arts',
            venueBadge: '',
            eventTypeLabel: 'Public',
            entryFeeLabel: 'Paid',
            ticketPrice: '$25.00',
            organizerName: 'Tunde Bakare',
            coverUrl: '/images/events/03.jpg',
            goingCount: 3,
            interestedCount: 77,
            ratingAvg: 4.7,
            ratingCount: 64,
            stats: { visitors: 184, registered: 290, attendance: 275 },
        },
        {
            creatorId: sam._id,
            title: 'WordCamps Developer Meetup',
            slug: 'wordcamps-developer-meetup',
            description: 'Monthly meetup for web developers, theme authors, and community organizers sharing open-source tooling and demos.',
            startDate: fmtDateIso(nowMs + 8 * 86400000),
            startTime: '05:00 PM',
            startAt: new Date(nowMs + 8 * 86400000),
            durationText: '2hr',
            location: 'Yaba Tech Hub, Lagos, Nigeria',
            isOnline: true,
            category: 'Technology',
            venueBadge: 'Online',
            eventTypeLabel: 'Online',
            entryFeeLabel: 'Free',
            ticketPrice: 'Free',
            organizerName: 'Grovia Engineering',
            coverUrl: '/images/events/04.jpg',
            goingCount: 3,
            interestedCount: 65,
            ratingAvg: 4.6,
            ratingCount: 52,
            stats: { visitors: 145, registered: 268, attendance: 240 },
        },
        {
            creatorId: judy._id,
            title: 'Photography & Visual Storytelling Workshop',
            slug: 'photography-visual-storytelling-workshop',
            description: 'Hands-on composition, natural lighting, and editorial visual framing session for creators and journalists.',
            startDate: fmtDateIso(nowMs + 12 * 86400000),
            startTime: '11:00 AM',
            startAt: new Date(nowMs + 12 * 86400000),
            durationText: '3hr',
            location: 'Osu Cultural Studio, Accra, Ghana',
            isOnline: false,
            category: 'Education',
            venueBadge: '',
            eventTypeLabel: 'Workshop',
            entryFeeLabel: 'Free',
            ticketPrice: 'Free',
            organizerName: 'Chidinma Okafor',
            coverUrl: '/images/events/05.jpg',
            goingCount: 2,
            interestedCount: 51,
            ratingAvg: 4.9,
            ratingCount: 41,
            stats: { visitors: 98, registered: 175, attendance: 162 },
        },
        {
            creatorId: amanda._id,
            title: 'Product Builders Beach Expo',
            slug: 'product-builders-beach-expo',
            description: 'Lightning demos, founder coffee chats, and product critique circles right on the coast.',
            startDate: fmtDateIso(nowMs + 18 * 86400000),
            startTime: '09:30 AM',
            startAt: new Date(nowMs + 18 * 86400000),
            durationText: '5hr',
            location: 'Elegushi Beach Lounge, Lekki, Lagos',
            isOnline: false,
            category: 'Business',
            venueBadge: 'Venue',
            eventTypeLabel: 'Public',
            entryFeeLabel: 'Paid',
            ticketPrice: '$35.00',
            organizerName: 'Kofi Mensah',
            coverUrl: '/images/events/06.jpg',
            goingCount: 2,
            interestedCount: 44,
            ratingAvg: 4.4,
            ratingCount: 37,
            stats: { visitors: 112, registered: 204, attendance: 190 },
        },
    ]);
    const event = seededEvents[0];
    await EventRsvp.create([
        { eventId: seededEvents[0]._id, userId: sam._id, status: 'going' },
        { eventId: seededEvents[0]._id, userId: lori._id, status: 'going' },
        { eventId: seededEvents[0]._id, userId: frances._id, status: 'going' },
        { eventId: seededEvents[0]._id, userId: judy._id, status: 'interested' },
        { eventId: seededEvents[1]._id, userId: lori._id, status: 'going' },
        { eventId: seededEvents[1]._id, userId: sam._id, status: 'interested' },
        { eventId: seededEvents[1]._id, userId: frances._id, status: 'going' },
        { eventId: seededEvents[2]._id, userId: frances._id, status: 'going' },
        { eventId: seededEvents[2]._id, userId: lori._id, status: 'going' },
        { eventId: seededEvents[3]._id, userId: sam._id, status: 'going' },
        { eventId: seededEvents[3]._id, userId: frances._id, status: 'going' },
        { eventId: seededEvents[3]._id, userId: amanda._id, status: 'interested' },
        { eventId: seededEvents[4]._id, userId: judy._id, status: 'going' },
        { eventId: seededEvents[4]._id, userId: frances._id, status: 'going' },
        { eventId: seededEvents[5]._id, userId: amanda._id, status: 'going' },
        { eventId: seededEvents[5]._id, userId: lori._id, status: 'going' },
    ]);

    const conv = await Conversation.create({
        type: 'direct',
        participants: [
            { userId: sam._id, role: 'member' },
            { userId: lori._id, role: 'member' },
        ],
        lastMessageText: 'Welcome to real-time messaging on Grovia!',
        lastSenderId: lori._id,
    });
    await Message.create({
        conversationId: conv._id,
        senderId: lori._id,
        body: 'Welcome to real-time messaging on Grovia!',
        readBy: [lori._id],
    });

    await Notification.create({
        recipientId: sam._id,
        actorIds: [judy._id],
        latestActorId: judy._id,
        type: 'friend_request',
        message: 'Chidinma Okafor sent you a friend request.',
        actionUrl: '/my-profile-connections',
    });

    await BlogPost.create([
        {
            authorId: frances._id,
            title: 'New comment moderation and support features, including live chat',
            slug: 'new-comment-moderation-and-support-features',
            category: 'Lifestyle',
            tags: ['community', 'moderation'],
            excerpt: 'How our new moderation queue and live chat keep communities safe and responsive.',
            bodyHtml: '<p>We launched an upgraded moderation queue, media lifecycle tracking, and real-time notifications.</p>',
        },
        {
            authorId: sam._id,
            title: 'Ten questions you should answer before scaling your community',
            slug: 'ten-questions-before-scaling-your-community',
            category: 'Engineering',
            tags: ['architecture', 'community'],
            excerpt: 'Designing feeds, permissions, and media storage for high engagement.',
            bodyHtml: '<p>Cursor pagination, atomic counters, and direct media uploads keep latency low.</p>',
        },
    ]);

    await HelpArticle.create([
        {
            authorId: sam._id,
            title: 'Getting started with your profile and connections',
            slug: 'getting-started-profile-connections',
            section: 'get_started',
            summary: 'Learn how to customize your bio, upload an avatar, and connect with peers.',
            bodyHtml: '<p>Open My Profile and click Edit profile to update your avatar, cover photo, and bio.</p>',
        },
        {
            authorId: sam._id,
            title: 'Enabling Two-Factor Authentication (2FA)',
            slug: 'enabling-two-factor-authentication',
            section: 'account_setup',
            summary: 'Secure your Grovia account with an authenticator app.',
            bodyHtml: '<p>Go to Settings > Privacy and safety > Use two-factor authentication to scan your QR code.</p>',
        },
    ]);

    await Report.create({
        reporterId: frances._id,
        targetType: 'post',
        targetId: post2._id,
        targetOwnerId: frances._id,
        reason: 'Sample moderation queue check',
        details: 'Demo report item for testing the Admin Moderation tab.',
        status: 'open',
    });

    const sponsoredCampaign = await AdCampaign.create({
        advertiserId: lori._id,
        sponsorName: 'Bootstrap: Front-end framework',
        sponsorLogoUrl: '/images/logo/12.svg',
        title: 'Bootstrap: Front-end framework',
        content: 'Quickly design and customize responsive mobile-first sites with Bootstrap.',
        footerNote: 'Currently v5.3 · Developer toolkit',
        imageUrl: '/images/post/3by2/02.jpg',
        ctaLabel: 'Download now',
        ctaUrl: 'https://getbootstrap.com',
        targetScope: 'all',
        targetLocations: ['Lagos', 'Abuja'],
        placements: ['feed', 'right_rail', 'video_feed', 'discovery'],
        durationDays: 14,
        budgetAmount: 1400,
        spentAmount: 55,
        billingRates: {
            costPerImpression: 0.05,
            costPerView: 0.10,
            costPerClick: 1,
            costPerEngagement: 0.5,
        },
        currency: 'NGN',
        paymentGateway: 'paystack',
        paymentStatus: 'paid',
        paymentReference: 'SOCAD-SEED-001',
        paidAt: new Date(nowFeed - 3600000),
        status: 'approved',
        reviewedBy: sam._id,
        reviewedAt: new Date(nowFeed - 3000000),
        startsAt: new Date(nowFeed - 3000000),
        endsAt: new Date(nowFeed + 14 * 86400000),
        impressions: 420,
        views: 180,
        clicks: 12,
        engagements: 8,
    });
    const seededSponsoredPost = await Post.create({
        authorId: lori._id,
        type: 'sponsored',
        title: 'Bootstrap: Front-end framework',
        content: 'Quickly design and customize responsive mobile-first sites with Bootstrap.',
        media: [{ url: '/images/post/3by2/02.jpg', thumbUrl: '/images/post/3by2/02.jpg', mimeType: 'image/jpeg' }],
        audience: 'public',
        locationCheckIn: 'Lagos, Nigeria',
        sponsoredMeta: {
            campaignId: sponsoredCampaign._id,
            sponsorName: 'Bootstrap: Front-end framework',
            sponsorLogoUrl: '/images/logo/12.svg',
            footerNote: 'Currently v5.3 · Developer toolkit',
            ctaLabel: 'Download now',
            ctaUrl: 'https://getbootstrap.com',
            targetScope: 'all',
            targetLocations: ['Lagos', 'Abuja'],
            placements: ['feed', 'right_rail', 'video_feed', 'discovery'],
            impressions: 420,
            views: 180,
            clicks: 12,
            engagements: 8,
            active: true,
            endsAt: new Date(nowFeed + 14 * 86400000),
        },
        createdAt: new Date(nowFeed - 2 * 60 * 60 * 1000),
    });
    await AdCampaign.updateOne({ _id: sponsoredCampaign._id }, { $set: { linkedPostId: seededSponsoredPost._id } });

    await AdCampaign.create({
        advertiserId: frances._id,
        sponsorName: 'Lagos Tech Founders Summit',
        sponsorLogoUrl: '/images/avatar/05.jpg',
        title: 'Lagos Tech Founders Summit',
        content: 'Join 500+ builders, investors, and product leaders in Victoria Island this month.',
        footerNote: 'Early bird tickets available',
        imageUrl: '',
        ctaLabel: 'Sign up',
        ctaUrl: '/events',
        targetLocations: ['Lagos'],
        durationDays: 7,
        budgetAmount: 700,
        currency: 'NGN',
        billingRates: {
            costPerImpression: 0.05,
            costPerView: 0.10,
            costPerClick: 1,
            costPerEngagement: 0.5,
        },
        paymentGateway: 'paystack',
        paymentStatus: 'paid',
        paymentReference: 'SOCAD-SEED-002',
        paidAt: new Date(nowFeed - 1200000),
        status: 'pending_review',
    });

    await PlatformConfig.findOneAndUpdate(
        { key: 'global' },
        {
            $setOnInsert: {
                key: 'global',
                registrationOpen: true,
                maintenanceMode: false,
                payments: {
                    paystackEnabled: Boolean(process.env.PAYSTACK_SECRET_KEY),
                    paystackPublicKey: process.env.PAYSTACK_PUBLIC_KEY || '',
                    paystackSecretKey: process.env.PAYSTACK_SECRET_KEY || '',
                    currency: 'NGN',
                    adDailyRate: 100,
                    adCostPerImpression: 0.05,
                    adCostPerView: 0.10,
                    adCostPerClick: 1,
                    adCostPerEngagement: 0.5,
                    adAutoApprovePaid: false,
                },
            },
        },
        { upsert: true }
    );

    const { seedSngineDefaults } = require('../services/sngineSeedDefaults');
    await seedSngineDefaults(sam, [lori, frances, judy, amanda]);

    console.log('[Seed] Successfully seeded Grovia full-stack data!');
    console.log('[Seed] Super Admin login: admin@mygrovia.com / megamisAma@#');
    console.log('[Seed] Moderator login:   adaeze@mygrovia.com / Social@1234');
    console.log('[Seed] Editor login:      tunde@mygrovia.com  / Social@1234');
    if (disconnectAfter) await disconnectDB();
    return true;
}

if (require.main === module) {
    seed().catch((err) => {
        console.error('[Seed] Error:', err);
        process.exit(1);
    });
}

module.exports = { seed };
