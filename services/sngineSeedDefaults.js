'use strict';

const {
    ProPackage,
    SystemCatalog,
    MediaCatalog,
    Forum,
    JobListing,
    CourseListing,
    MarketProduct,
    FundingCampaign,
    OfferListing,
    Gift,
    StaticPage,
    SpamControl,
    Game,
    Movie,
    DatingProfile,
    Merit,
    Post,
    LiveStream,
    User,
    UserSocialMeta,
} = require('../models');
const { SNGINE_LANGUAGES } = require('../config/i18n');
const SNGINE_SEED_DATA = require('../config/sngine-seed-data.json');

async function seedSngineDefaults(founderUser, demoUsers = []) {
    if (!founderUser) {
        const users = await User.find().sort({ isFounder: -1, createdAt: 1 }).limit(10).lean();
        founderUser = users[0] || null;
        if (!demoUsers.length) demoUsers = users.slice(1);
    }
    const authorId = founderUser?._id;
    const altUserId = (demoUsers[0] && demoUsers[0]._id) || authorId;

    // 1. Pro Packages (Grovia Student Plus / Pro Creator / Enterprise)
    if (await ProPackage.countDocuments() === 0) {
        await ProPackage.insertMany([
            {
                name: 'Grovia Student Plus',
                slug: 'student-plus',
                price: 1500,
                currency: 'NGN',
                periodNum: 1,
                period: 'month',
                color: '#0f6fec',
                verificationBadgeEnabled: false,
                boostPostsEnabled: true,
                boostPostsLimit: 5,
                boostPagesEnabled: true,
                boostPagesLimit: 5,
                boostGroupsEnabled: true,
                boostGroupsLimit: 5,
                boostEventsEnabled: true,
                boostEventsLimit: 5,
                pointsBonus: 0,
                customDescription: 'Featured member spotlight, full creator & AI tools, and boost up to 5 posts, pages, groups, and events.',
                order: 1,
            },
            {
                name: 'Grovia Pro Creator',
                slug: 'pro-creator',
                price: 5000,
                currency: 'NGN',
                periodNum: 1,
                period: 'month',
                color: '#FF442A',
                verificationBadgeEnabled: true,
                boostPostsEnabled: true,
                boostPostsLimit: 10,
                boostPagesEnabled: true,
                boostPagesLimit: 10,
                boostGroupsEnabled: true,
                boostGroupsLimit: 10,
                boostEventsEnabled: true,
                boostEventsLimit: 10,
                pointsBonus: 0,
                customDescription: 'Featured member spotlight, verified badge, full creator monetization, and boost up to 10 posts, pages, groups, and events.',
                order: 2,
            },
            {
                name: 'Grovia Enterprise',
                slug: 'enterprise',
                price: 15000,
                currency: 'NGN',
                periodNum: 1,
                period: 'year',
                color: '#10b981',
                verificationBadgeEnabled: true,
                boostPostsEnabled: true,
                boostPostsLimit: 25,
                boostPagesEnabled: true,
                boostPagesLimit: 25,
                boostGroupsEnabled: true,
                boostGroupsLimit: 25,
                boostEventsEnabled: true,
                boostEventsLimit: 25,
                pointsBonus: 0,
                customDescription: 'Featured member spotlight, verified badge, built for universities, startups & organizations, and boost up to 25 posts, pages, groups, and events.',
                order: 3,
            },
        ]);
    }

    // 2. System Catalogs (Countries, Currencies, Genders, Languages, Reactions, Categories)
    if (await SystemCatalog.countDocuments({ catalogType: 'currency' }) === 0) {
        await SystemCatalog.insertMany([
            { catalogType: 'currency', code: 'NGN', name: 'Nigerian Naira', symbol: '₦', rate: 1, isDefault: true, order: 1 },
            { catalogType: 'currency', code: 'USD', name: 'US Dollar', symbol: '$', rate: 1600, isDefault: false, order: 2 },
            { catalogType: 'currency', code: 'GHS', name: 'Ghanaian Cedi', symbol: '₵', rate: 105, isDefault: false, order: 3 },
            { catalogType: 'currency', code: 'KES', name: 'Kenyan Shilling', symbol: 'KSh', rate: 12.4, isDefault: false, order: 4 },
            { catalogType: 'currency', code: 'ZAR', name: 'South African Rand', symbol: 'R', rate: 88, isDefault: false, order: 5 },
            { catalogType: 'currency', code: 'XOF', name: 'West African CFA', symbol: 'CFA', rate: 2.6, isDefault: false, order: 6 },
        ]);
    }

    // All 245 Sngine PHP countries with emoji flags & dial codes
    const existingCountries = await SystemCatalog.countDocuments({ catalogType: 'country' });
    if (existingCountries < SNGINE_SEED_DATA.countries.length) {
        const bulkOps = SNGINE_SEED_DATA.countries.map((c) => ({
            updateOne: {
                filter: { catalogType: 'country', code: c.code },
                update: {
                    $set: {
                        name: c.name,
                        icon: c.flag,
                        phoneCode: c.phoneCode,
                        order: c.order,
                        enabled: true,
                    },
                    $setOnInsert: {
                        catalogType: 'country',
                        code: c.code,
                        vatPercent: c.code === 'NG' ? 7.5 : c.vatPercent,
                        isDefault: c.isDefault,
                    },
                },
                upsert: true,
            },
        }));
        await SystemCatalog.bulkWrite(bulkOps, { ordered: false }).catch(() => {});
    }

    // All 15 Sngine PHP dating interests with emoji icons
    const existingInterests = await SystemCatalog.countDocuments({ catalogType: 'dating_interest' });
    if (existingInterests < SNGINE_SEED_DATA.datingInterests.length) {
        const bulkOps = SNGINE_SEED_DATA.datingInterests.map((it) => ({
            updateOne: {
                filter: { catalogType: 'dating_interest', code: it.code },
                update: {
                    $setOnInsert: {
                        catalogType: 'dating_interest',
                        code: it.code,
                        name: it.name,
                        icon: it.icon,
                        order: it.order,
                        enabled: true,
                    },
                },
                upsert: true,
            },
        }));
        await SystemCatalog.bulkWrite(bulkOps, { ordered: false }).catch(() => {});
    }

    if (await SystemCatalog.countDocuments({ catalogType: 'gender' }) === 0) {
        await SystemCatalog.insertMany([
            { catalogType: 'gender', code: 'male', name: 'Male', order: 1 },
            { catalogType: 'gender', code: 'female', name: 'Female', order: 2 },
            { catalogType: 'gender', code: 'other', name: 'Other', order: 3 },
        ]);
    }

    const existingLangCount = await SystemCatalog.countDocuments({ catalogType: 'language' });
    if (existingLangCount < SNGINE_LANGUAGES.length) {
        for (let idx = 0; idx < SNGINE_LANGUAGES.length; idx += 1) {
            const lang = SNGINE_LANGUAGES[idx];
            await SystemCatalog.findOneAndUpdate(
                { catalogType: 'language', code: lang.code },
                {
                    $setOnInsert: {
                        catalogType: 'language',
                        code: lang.code,
                        name: lang.title,
                        dir: lang.dir,
                        image: lang.flag,
                        isDefault: Boolean(lang.default),
                        enabled: true,
                        order: idx + 1,
                    },
                },
                { upsert: true }
            );
        }
    }

    if (await SystemCatalog.countDocuments({ catalogType: 'reaction' }) === 0) {
        await SystemCatalog.insertMany([
            { catalogType: 'reaction', code: 'like', name: 'Like', color: '#0f6fec', image: '/nova/images/reactions/like.png', order: 1 },
            { catalogType: 'reaction', code: 'love', name: 'Love', color: '#f25268', image: '/nova/images/reactions/love.png', order: 2 },
            { catalogType: 'reaction', code: 'haha', name: 'Haha', color: '#f3b715', image: '/nova/images/reactions/haha.png', order: 3 },
            { catalogType: 'reaction', code: 'yay', name: 'Yay', color: '#f3b715', image: '/nova/images/reactions/yay.png', order: 4 },
            { catalogType: 'reaction', code: 'wow', name: 'Wow', color: '#f3b715', image: '/nova/images/reactions/wow.png', order: 5 },
            { catalogType: 'reaction', code: 'sad', name: 'Sad', color: '#f3b715', image: '/nova/images/reactions/sad.png', order: 6 },
            { catalogType: 'reaction', code: 'angry', name: 'Angry', color: '#e74c3c', image: '/nova/images/reactions/angry.png', order: 7 },
        ]);
    }

    if (await SystemCatalog.countDocuments({ catalogType: 'category' }) === 0) {
        const domainCats = {
            pages: ['Technology', 'Education', 'Business & Startups', 'Design & Creative', 'News & Media', 'Entertainment'],
            groups: ['Campus & Students', 'Software Engineering', 'Product & Design', 'Founders & Startups', 'Career & Internships', 'Finance & Fintech'],
            events: ['Technology', 'Career Fair', 'Workshop & Bootcamp', 'Business & Networking', 'Music & Arts', 'Education'],
            blogs: ['Technology', 'Career Advice', 'Campus Life', 'Engineering', 'Startups', 'Design'],
            market: ['Electronics & Laptops', 'Books & Study Notes', 'Fashion & Apparel', 'Digital Templates', 'Campus Essentials', 'Services'],
            jobs: ['Software Engineering', 'Product Design', 'Data & AI', 'Marketing & Growth', 'Finance & Ops', 'Internships & Graduate'],
            courses: ['Web & Mobile Dev', 'Data Science & AI', 'UI/UX Design', 'Business & Finance', 'Cloud & DevOps', 'Exam Prep'],
            funding: ['Tuition & Scholarships', 'Student Research', 'Community Projects', 'Startup Prototype', 'Medical & Relief'],
            offers: ['Student Discounts', 'Tech Gear Deals', 'Course Vouchers', 'Event Tickets'],
            videos: ['Tech & Coding', 'Education', 'Campus Vlogs', 'Career Talks', 'Entertainment'],
            live: ['Coding Live', 'Career Q&A', 'Campus Events', 'Tech Talks', 'Study With Me', 'General'],
            merits: ['Helpful Mentor', 'Top Contributor', 'Brilliant Solution', 'Team Player', 'Community Builder'],
            reports: ['Spam or Scam', 'Harassment or Hate', 'Misinformation', 'Inappropriate Content', 'Copyright Violation'],
            apps: ['Education', 'Productivity', 'Developer Tools', 'Social & Communication'],
        };
        const rows = [];
        for (const [domain, names] of Object.entries(domainCats)) {
            names.forEach((name, idx) => {
                rows.push({
                    catalogType: 'category',
                    domain,
                    code: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
                    name,
                    order: idx + 1,
                });
            });
        }
        await SystemCatalog.insertMany(rows);
    }

    // 3. Colored Post Patterns
    if (await MediaCatalog.countDocuments({ catalogType: 'colored_pattern' }) === 0) {
        await MediaCatalog.insertMany([
            { catalogType: 'colored_pattern', title: 'Grovia Sunset', patternType: 'color', backgroundColor1: '#FF442A', backgroundColor2: '#f97316', textColor: '#ffffff', order: 1 },
            { catalogType: 'colored_pattern', title: 'Ocean Pulse', patternType: 'color', backgroundColor1: '#0f6fec', backgroundColor2: '#06b6d4', textColor: '#ffffff', order: 2 },
            { catalogType: 'colored_pattern', title: 'Emerald Campus', patternType: 'color', backgroundColor1: '#059669', backgroundColor2: '#10b981', textColor: '#ffffff', order: 3 },
            { catalogType: 'colored_pattern', title: 'Midnight Indigo', patternType: 'color', backgroundColor1: '#1e1b4b', backgroundColor2: '#4338ca', textColor: '#ffffff', order: 4 },
            { catalogType: 'colored_pattern', title: 'Royal Berry', patternType: 'color', backgroundColor1: '#7e22ce', backgroundColor2: '#ec4899', textColor: '#ffffff', order: 5 },
        ]);
    }

    // 3b. Official Chat & Comment Stickers (20 Sngine PNG stickers)
    if (await MediaCatalog.countDocuments({ catalogType: 'sticker' }) === 0) {
        const stickerRows = Array.from({ length: 20 }, (_, idx) => {
            const num = idx + 1;
            return {
                catalogType: 'sticker',
                title: `Sticker ${num}`,
                image: `/nova/images/stickers/${num}.png`,
                order: num,
            };
        });
        await MediaCatalog.insertMany(stickerRows);
    }

    // 4. Gifts
    if (await Gift.countDocuments() === 0) {
        await Gift.insertMany([
            { title: 'Coffee Boost', image: '/nova/images/reactions/yay.png', price: 200 },
            { title: 'Golden Star', image: '/nova/images/reactions/love.png', price: 500 },
            { title: 'Crown Respect', image: '/nova/images/reactions/wow.png', price: 1000 },
        ]);
    }

    // 5. Forums, Jobs, Courses, Market, Funding, Offers (Pan-African student & pro examples)
    if (authorId && await Forum.countDocuments() === 0) {
        const rootTech = await Forum.create({
            name: 'Engineering & Software',
            slug: 'engineering-software',
            description: 'Ask technical questions, share Node.js / AI / mobile projects, and review code with peers across Africa.',
            order: 1,
            threads: [{
                authorId,
                title: 'Welcome to Grovia Engineering Forums — Introduce Your Stack!',
                text: 'Share what you are currently building, your university or company, and any technical blockers we can help solve together.',
                views: 42,
            }],
        });
        await Forum.create({
            name: 'Scholarships, NYSC & Career Prep',
            slug: 'scholarships-career-prep',
            description: 'CV reviews, graduate trainee tips, remote job prep, and Pan-African scholarship announcements.',
            order: 2,
            threads: [{
                authorId: altUserId,
                title: '2026 Tech Internships & Graduate Roles Thread (Lagos, Nairobi, Accra, Remote)',
                text: 'Drop verified internship links and interview experiences below to help final-year students land strong offers.',
                views: 87,
            }],
        });
        void rootTech;
    }

    if (authorId && await JobListing.countDocuments() === 0) {
        await JobListing.insertMany([
            {
                authorId,
                title: 'Full-Stack Node.js Engineer (Remote / Lagos)',
                description: 'Build high-performance web applications serving students and professionals across Africa using Node.js, Express, MongoDB, and Cloudflare.',
                category: 'Software Engineering',
                location: 'Victoria Island, Lagos, Nigeria',
                salaryMinimum: 450000,
                salaryMaximum: 850000,
                currency: 'NGN',
                paySalaryPer: 'per_month',
                jobType: 'full_time',
                coverImage: '/images/post/3by2/01.jpg',
            },
            {
                authorId: altUserId,
                title: 'Product Design Intern (UI/UX)',
                description: 'Join a fast-moving Lagos fintech design team for a 6-month paid internship with mentorship and portfolio reviews.',
                category: 'Internships & Graduate',
                location: 'Yaba, Lagos, Nigeria',
                salaryMinimum: 180000,
                salaryMaximum: 250000,
                currency: 'NGN',
                paySalaryPer: 'per_month',
                jobType: 'internship',
                coverImage: '/images/post/3by2/02.jpg',
            },
        ]);
    }

    if (authorId && await CourseListing.countDocuments() === 0) {
        await CourseListing.insertMany([
            {
                authorId,
                title: 'Modern Full-Stack JavaScript & Cloud Deployment',
                description: 'Hands-on cohort covering Express 5, MongoDB Atlas, Cloudflare R2, Pusher Realtime, and Vercel Serverless.',
                category: 'Web & Mobile Dev',
                location: 'Online · Live Weekly Labs',
                fees: 25000,
                currency: 'NGN',
                coverImage: '/images/events/01.jpg',
            },
            {
                authorId: altUserId,
                title: 'Practical Data Analytics & Python for African Markets',
                description: 'Master SQL, Python pandas, and executive dashboards using real fintech and telecom datasets.',
                category: 'Data Science & AI',
                location: 'Online / Ikeja Hub, Lagos',
                fees: 15000,
                currency: 'NGN',
                coverImage: '/images/events/02.jpg',
            },
        ]);
    }

    if (authorId && await MarketProduct.countDocuments() === 0) {
        await MarketProduct.insertMany([
            {
                sellerId: altUserId,
                name: 'Complete Software Engineering Interview Prep Kit (PDF + Notion)',
                description: 'Curated DSA notes, system design templates, and CV checklists used by engineers across Lagos, Nairobi, and London.',
                price: 5000,
                currency: 'NGN',
                quantity: 50,
                category: 'Digital Templates',
                condition: 'new',
                isDigital: true,
                location: 'Lagos, Nigeria',
                photos: ['/images/post/4by3/01.jpg'],
            },
            {
                sellerId: authorId,
                name: 'USB-C Ergonomic Laptop Stand (Aluminum)',
                description: 'Foldable aluminum stand ideal for campus libraries, coworking hubs, and remote work setups.',
                price: 18500,
                currency: 'NGN',
                quantity: 12,
                category: 'Electronics & Laptops',
                condition: 'new',
                location: 'Ikeja, Lagos, Nigeria',
                photos: ['/images/post/4by3/02.jpg'],
            },
        ]);
    }

    if (authorId && await FundingCampaign.countDocuments() === 0) {
        await FundingCampaign.create({
            authorId,
            title: 'Grovia Campus Laptop Micro-Grants 2026',
            description: 'Helping 25 high-performing Computer Science undergraduates across Nigerian universities get refurbished coding laptops.',
            category: 'Tuition & Scholarships',
            amount: 2500000,
            raisedAmount: 840000,
            currency: 'NGN',
            coverImage: '/images/events/03.jpg',
        });
    }

    if (authorId && await OfferListing.countDocuments() === 0) {
        await OfferListing.create({
            authorId,
            title: '30% Off Student Coworking Pass — Yaba Tech Hub',
            description: 'Present your verified Grovia profile at reception to unlock 30% off monthly hot-desk access with fiber Wi-Fi and backup power.',
            category: 'Student Discounts',
            discountType: 'discount_percent',
            discountPercent: 30,
            price: 20000,
            thumbnail: '/images/events/04.jpg',
        });
    }

    // 6. Static Pages & Default Anti-Spam Rules (richly designed footer legal & info pages)
    const defaultStaticPages = [
        {
            itemType: 'static_page',
            url: 'about',
            title: 'About Grovia',
            text: `<h2>Built for Africa's Next Generation of Students, Creators &amp; Professionals</h2>
<p><strong>Grovia</strong> is a modern Pan-African social network and opportunity hub designed to connect ambitious university students, early-career builders, creators, educators, and industry leaders across Africa and the global diaspora.</p>
<blockquote>Our mission is simple: turn everyday social connections into real knowledge, career opportunities, communities, and sustainable creator income.</blockquote>
<h3>What You Can Do on Grovia</h3>
<ul>
  <li><strong>Real-Time Community Feeds &amp; Stories:</strong> Share posts, polls, photos, short Reels, long-form Watch videos, and 24-hour Stories with automatic English &harr; French translation.</li>
  <li><strong>Groups, Pages &amp; Events:</strong> Launch campus tech clubs, professional societies, brand pages, and live online or in-person events.</li>
  <li><strong>Careers, Learning &amp; Commerce:</strong> Discover internships and remote roles in <em>Jobs</em>, enroll in practical <em>Courses</em>, fund student projects in <em>Funding</em>, and trade safely in the <em>Marketplace</em>.</li>
  <li><strong>Direct Messaging, Calls &amp; Live Broadcasts:</strong> Chat in real time with stickers, media sharing, voice/video calls, and interactive live workshops.</li>
  <li><strong>Creator Economy &amp; Merits:</strong> Recognize standout contributors with monthly Merits, earn through Pro memberships and paid posts, and run affordable local-currency ad campaigns.</li>
</ul>
<h3>Our Values</h3>
<ol>
  <li><strong>Authenticity First:</strong> Verified badges, clear community moderation, and real human connections.</li>
  <li><strong>Fast &amp; Data-Conscious:</strong> Engineered as an installable Progressive Web App (PWA) with lightweight media delivery so Grovia stays fast even on mobile networks.</li>
  <li><strong>Local Currency, Global Reach:</strong> Seamless NGN and USD support powered by Paystack and built-in creator wallets.</li>
</ol>
<hr>
<p>Have a partnership idea, campus ambassador request, or press inquiry? Visit our <a href="/contacts">Contact Us</a> page to reach the Grovia team directly.</p>`,
            inFooter: true,
            order: 1,
        },
        {
            itemType: 'static_page',
            url: 'privacy',
            title: 'Privacy Policy',
            text: `<p><em>Effective Date: January 1, 2026 &middot; Grovia Platform</em></p>
<p>At <strong>Grovia</strong>, your privacy and ownership of your personal data come first. This Privacy Policy explains what information we collect, how we use and protect it, and the controls you have over your account at any time.</p>
<h3>1. Information We Collect</h3>
<ul>
  <li><strong>Account &amp; Profile Details:</strong> Your name, username, email address, profile photo, optional education/work history, bio, and language preference.</li>
  <li><strong>Content You Share:</strong> Posts, comments, polls, messages, stories, uploaded photos/videos, marketplace listings, job applications, and group activity.</li>
  <li><strong>Technical &amp; Security Signals:</strong> Session identifiers, approximate city/country for feed relevance and local currency display, and device/browser headers used to prevent abuse and unauthorized logins.</li>
</ul>
<h3>2. How We Use Your Information</h3>
<ul>
  <li>Deliver personalized feeds, real-time messaging, notifications, and EN &harr; FR auto-translation.</li>
  <li>Protect accounts with CSRF protection, encrypted password hashing, session tracking, and anti-spam safeguards.</li>
  <li>Process voluntary wallet deposits, ad campaigns, Pro upgrades, and creator payouts transparently.</li>
</ul>
<h3>3. Storage, Security &amp; Data Ownership</h3>
<p>You retain full ownership of the content you publish on Grovia. Uploaded media is stored securely on encrypted cloud object storage (Cloudflare R2) and database records are protected with transport encryption and strict access controls. <strong>We never sell your personal information to third-party data brokers.</strong></p>
<h3>4. Your Privacy Controls</h3>
<ul>
  <li><strong>Profile Lock &amp; Audience Controls:</strong> Choose Public, Friends/Followers, or Only Me on posts and lock your profile anytime from <a href="/settings/privacy">Privacy Settings</a>.</li>
  <li><strong>Blocking &amp; Session Management:</strong> Manage active sessions and blocked accounts directly in <a href="/settings/security/sessions">Security Settings</a>.</li>
  <li><strong>Download or Delete Your Data:</strong> Export your account information or deactivate/delete your account from <a href="/settings/information">Your Information</a>.</li>
</ul>
<h3>5. Contact Privacy Team</h3>
<p>If you have questions about this Privacy Policy or data protection rights (NDPR / GDPR), please reach us through our <a href="/contacts">Contact Page</a>.</p>`,
            inFooter: true,
            order: 2,
        },
        {
            itemType: 'static_page',
            url: 'terms',
            title: 'Terms of Service',
            text: `<p><em>Effective Date: January 1, 2026 &middot; Grovia Platform</em></p>
<p>Welcome to <strong>Grovia</strong>. By creating an account or accessing any Grovia service (web or installable PWA), you agree to these Terms of Service and our community safety standards.</p>
<h3>1. Eligibility &amp; Account Responsibility</h3>
<ul>
  <li>You must provide accurate registration details and keep your account credentials confidential.</li>
  <li>You are responsible for all activity conducted under your account and agree to notify us immediately of any unauthorized access.</li>
</ul>
<h3>2. Community Conduct &amp; Acceptable Use</h3>
<p>Grovia is built for constructive collaboration, learning, and networking. The following are strictly prohibited:</p>
<ul>
  <li>Harassment, hate speech, impersonation, or sharing non-consensual private information.</li>
  <li>Spam, automated scraping, phishing links, fraudulent job/marketplace listings, or deceptive ad campaigns.</li>
  <li>Uploading illegal, violent, or copyright-infringing media.</li>
</ul>
<h3>3. Content Rights &amp; License</h3>
<p>You own all rights to the posts, articles, courses, products, and media you create on Grovia. You grant Grovia a limited, non-exclusive license to host, display, translate, and distribute that content solely to operate and improve the platform according to your chosen privacy settings.</p>
<h3>4. Payments, Ads &amp; Creator Monetization</h3>
<ul>
  <li>Wallet top-ups, Pro memberships, sponsored ad campaigns, and marketplace orders are subject to clear upfront pricing in NGN or USD.</li>
  <li>Ad spend is metered transparently based on verified clicks (CPC) or views (CPV) up to your set campaign budget.</li>
</ul>
<h3>5. Moderation &amp; Enforcement</h3>
<p>Grovia moderators and administrators may hide content, suspend accounts, or remove listings that violate these terms. Members may submit an appeal or inquiry via our <a href="/contacts">Support &amp; Contact Page</a>.</p>`,
            inFooter: true,
            order: 3,
        },
        {
            itemType: 'static_page',
            url: 'cookies',
            title: 'Cookie Policy',
            text: `<p><em>Effective Date: January 1, 2026 &middot; Grovia Platform</em></p>
<p>Grovia uses a minimal set of cookies and browser storage to keep your sessions secure, remember your language and light/dark theme preferences, and make page navigation fast on both desktop and mobile devices.</p>
<h3>Cookies We Use</h3>
<table>
  <thead>
    <tr>
      <th>Cookie / Storage</th>
      <th>Category</th>
      <th>Purpose</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><code>social.sid</code></td>
      <td>Strictly Necessary</td>
      <td>Maintains your authenticated Grovia session safely across page navigations.</td>
    </tr>
    <tr>
      <td><code>CSRF Token</code></td>
      <td>Security</td>
      <td>Protects forms, messages, payments, and AJAX actions from cross-site request forgery.</td>
    </tr>
    <tr>
      <td><code>s_lang</code> / <code>social_lang</code></td>
      <td>Preferences</td>
      <td>Remembers your chosen interface &amp; auto-translation language (English, French, etc.).</td>
    </tr>
    <tr>
      <td><code>sngine_night_mode</code></td>
      <td>Preferences</td>
      <td>Preserves your light or dark mode appearance preference and PWA status bar color.</td>
    </tr>
    <tr>
      <td><code>grovia_currency</code></td>
      <td>Preferences</td>
      <td>Remembers your preferred pricing currency (NGN or USD).</td>
    </tr>
  </tbody>
</table>
<h3>Managing Cookies</h3>
<p>You can clear or block non-essential cookies through your browser settings at any time. Please note that disabling strictly necessary session or security cookies may prevent you from signing in or posting on Grovia.</p>`,
            inFooter: true,
            order: 4,
        },
    ];
    for (const sp of defaultStaticPages) {
        await StaticPage.findOneAndUpdate(
            { itemType: 'static_page', url: sp.url },
            { $setOnInsert: sp },
            { upsert: true }
        ).catch(() => {});
    }

    // Official Sngine profile photo moderation decline reasons
    if (await UserSocialMeta.countDocuments({ metaType: 'profile_photo_reason' }) === 0) {
        await UserSocialMeta.insertMany(
            SNGINE_SEED_DATA.photoDeclineReasons.map((r) => ({ metaType: 'profile_photo_reason', title: r.title }))
        ).catch(() => {});
    }

    // 7. Games, Movies, Genres, Dating Profiles & Merits (Full Sngine PHP 5.1 module parity)
    if (await SystemCatalog.countDocuments({ catalogType: 'category', domain: 'games' }) < SNGINE_SEED_DATA.gamesGenres.length) {
        const bulkOps = SNGINE_SEED_DATA.gamesGenres.map((g) => ({
            updateOne: {
                filter: { catalogType: 'category', domain: 'games', code: g.code },
                update: {
                    $setOnInsert: {
                        catalogType: 'category',
                        domain: 'games',
                        code: g.code,
                        name: g.name,
                        description: g.description || `Top ${g.name.toLowerCase()} browser games on Grovia.`,
                        order: g.order,
                    },
                },
                upsert: true,
            },
        }));
        await SystemCatalog.bulkWrite(bulkOps, { ordered: false }).catch(() => {});
    }
    if (await SystemCatalog.countDocuments({ catalogType: 'category', domain: 'movies' }) < SNGINE_SEED_DATA.moviesGenres.length) {
        const bulkOps = SNGINE_SEED_DATA.moviesGenres.map((g) => ({
            updateOne: {
                filter: { catalogType: 'category', domain: 'movies', code: g.code },
                update: {
                    $setOnInsert: {
                        catalogType: 'category',
                        domain: 'movies',
                        code: g.code,
                        name: g.name,
                        description: g.description || `Curated ${g.name.toLowerCase()} titles on Grovia Cinema.`,
                        order: g.order,
                    },
                },
                upsert: true,
            },
        }));
        await SystemCatalog.bulkWrite(bulkOps, { ordered: false }).catch(() => {});
    }

    // Ensure official Sngine merits categories have images
    for (const mc of SNGINE_SEED_DATA.meritsCategories) {
        await SystemCatalog.findOneAndUpdate(
            { catalogType: 'category', domain: 'merits', code: mc.code },
            {
                $setOnInsert: {
                    catalogType: 'category',
                    domain: 'merits',
                    code: mc.code,
                    name: mc.name,
                    description: mc.description,
                    image: mc.image,
                    order: mc.order,
                },
            },
            { upsert: true }
        ).catch(() => {});
    }

    // Self-hosted responsive HTML5 games (zero external iframe blocking; mobile touch + desktop controls)
    const GROVIA_HTML5_GAMES = [
        {
            title: '2048 Classic',
            slug: '2048-classic',
            description: 'Slide and merge matching numbered tiles to reach 2048. Swipe on mobile or use Arrow / WASD keys on desktop. Tracks your best score automatically.',
            source: '/games/2048.html',
            thumbnail: '/images/games/2048.svg',
            genres: ['Puzzle', 'Strategy'],
        },
        {
            title: 'Snake Neon',
            slug: 'snake-neon',
            description: 'Fast-paced neon arcade snake with speed scaling, swipe and on-screen D-pad controls for mobile, and Arrow / WASD keys for desktop.',
            source: '/games/snake.html',
            thumbnail: '/images/games/snake.svg',
            genres: ['Arcade', 'Action'],
        },
        {
            title: 'Flappy Sky',
            slug: 'flappy-sky',
            description: 'Tap, click, or press Space to guide your flyer through endless sky pipes and beat your personal best.',
            source: '/games/flappy.html',
            thumbnail: '/images/games/flappy.svg',
            genres: ['Arcade', 'Casual'],
        },
        {
            title: 'Brick Breaker',
            slug: 'brick-breaker',
            description: 'Smash colorful neon brick walls across escalating levels. Drag on mobile or use mouse / Arrow keys on desktop.',
            source: '/games/breakout.html',
            thumbnail: '/images/games/breakout.svg',
            genres: ['Arcade', 'Action'],
        },
        {
            title: 'Tic-Tac-Toe AI',
            slug: 'tic-tac-toe-ai',
            description: 'Challenge a smart AI opponent or play locally with a friend in classic 2-player pass-and-play mode.',
            source: '/games/tictactoe.html',
            thumbnail: '/images/games/tictactoe.svg',
            genres: ['Board', 'Strategy'],
        },
        {
            title: 'Memory Match',
            slug: 'memory-match',
            description: 'Test your focus and speed by flipping and matching all pairs in the fewest moves and shortest time.',
            source: '/games/memory.html',
            thumbnail: '/images/games/memory.svg',
            genres: ['Puzzle', 'Casual'],
        },
        {
            title: 'Word Scramble',
            slug: 'word-scramble',
            description: 'Unscramble career, campus, tech, finance, and African city words to build your streak and sharpen vocabulary.',
            source: '/games/wordscramble.html',
            thumbnail: '/images/games/wordscramble.svg',
            genres: ['Word', 'Education', 'Trivia'],
        },
        {
            title: 'Quick Math Rush',
            slug: 'quick-math-rush',
            description: 'Beat the 60-second clock in a fast mental arithmetic sprint designed for students and sharp professionals.',
            source: '/games/mathrush.html',
            thumbnail: '/images/games/mathrush.svg',
            genres: ['Education', 'Logic'],
        },
        {
            title: 'Minesweeper Pro',
            slug: 'minesweeper-pro',
            description: 'Classic logic puzzle with mobile Flag Mode toggle and desktop right-click support. Clear every safe tile.',
            source: '/games/minesweeper.html',
            thumbnail: '/images/games/minesweeper.svg',
            genres: ['Logic', 'Strategy', 'Puzzle'],
        },
        {
            title: 'Typing Speed Pro',
            slug: 'typing-speed-pro',
            description: 'Practice career and productivity sentences while tracking live WPM, accuracy percentage, and your best score.',
            source: '/games/typing.html',
            thumbnail: '/images/games/typing.svg',
            genres: ['Education', 'Productivity'],
        },
        {
            title: 'Chess Master AI',
            slug: 'chess-master-ai',
            description: 'Full 8×8 chess with legal move validation, check/checkmate detection, pawn promotion, AI opponent, and 2-player mode.',
            source: '/games/chess.html',
            thumbnail: '/images/games/chess.svg',
            genres: ['Board', 'Strategy'],
        },
        {
            title: 'Checkers Pro',
            slug: 'checkers-pro',
            description: 'Classic diagonal checkers with forced captures, king promotions, smart AI, and 2-player pass-and-play.',
            source: '/games/checkers.html',
            thumbnail: '/images/games/checkers.svg',
            genres: ['Board', 'Strategy'],
        },
        {
            title: 'Connect Four Pro',
            slug: 'connect-four-pro',
            description: 'Strategic 7×6 gravity grid with tactical win/block AI and 2-player local mode.',
            source: '/games/connect4.html',
            thumbnail: '/images/games/connect4.svg',
            genres: ['Board', 'Strategy'],
        },
        {
            title: 'Reversi Othello',
            slug: 'reversi-othello',
            description: 'Outflank and flip discs on an 8×8 board with legal move hints and a corner-aware AI opponent.',
            source: '/games/reversi.html',
            thumbnail: '/images/games/reversi.svg',
            genres: ['Board', 'Strategy'],
        },
        {
            title: 'Battleship Command',
            slug: 'battleship-command',
            description: 'Scan the naval grid and sink all four hidden enemy vessels in the fewest shots possible.',
            source: '/games/battleship.html',
            thumbnail: '/images/games/battleship.svg',
            genres: ['Strategy', 'Board'],
        },
        {
            title: 'Sudoku Master',
            slug: 'sudoku-master',
            description: 'Classic 9×9 number logic puzzle with randomized boards, error tracking, timer, and touch keypad.',
            source: '/games/sudoku.html',
            thumbnail: '/images/games/sudoku.svg',
            genres: ['Puzzle', 'Logic'],
        },
        {
            title: 'Sokoban Warehouse',
            slug: 'sokoban-warehouse',
            description: 'Multi-level spatial logic game: push every crate onto its target marker using arrows or mobile D-pad.',
            source: '/games/sokoban.html',
            thumbnail: '/images/games/sokoban.svg',
            genres: ['Puzzle', 'Logic'],
        },
        {
            title: 'Lights Out Matrix',
            slug: 'lights-out-matrix',
            description: 'Toggle orthogonal tiles to turn every glowing light off across a solvable 5×5 logic matrix.',
            source: '/games/lightsout.html',
            thumbnail: '/images/games/lightsout.svg',
            genres: ['Puzzle', 'Logic'],
        },
        {
            title: 'Sliding 15-Puzzle',
            slug: 'sliding-15-puzzle',
            description: 'Arrange tiles 1 through 15 in ascending order in the fewest moves and shortest time.',
            source: '/games/fifteen.html',
            thumbnail: '/images/games/fifteen.svg',
            genres: ['Puzzle', 'Classic'],
        },
        {
            title: 'Nonogram Picross',
            slug: 'nonogram-picross',
            description: 'Deduce hidden grid patterns using row and column numerical clues with Fill and Mark X modes.',
            source: '/games/nonogram.html',
            thumbnail: '/images/games/nonogram.svg',
            genres: ['Puzzle', 'Logic'],
        },
        {
            title: 'Wordle Pro',
            slug: 'wordle-pro',
            description: 'Guess the hidden 5-letter business and strategy word in 6 attempts using color-coded deduction.',
            source: '/games/wordle.html',
            thumbnail: '/images/games/wordle.svg',
            genres: ['Word', 'Trivia'],
        },
        {
            title: 'Hangman Executive',
            slug: 'hangman-executive',
            description: 'Test business, tech, product, and finance vocabulary before running out of tries.',
            source: '/games/hangman.html',
            thumbnail: '/images/games/hangman.svg',
            genres: ['Word', 'Education'],
        },
        {
            title: 'Mastermind Codebreaker',
            slug: 'mastermind-codebreaker',
            description: 'Crack the secret 4-color code in 8 guesses using exact and partial match deduction clues.',
            source: '/games/mastermind.html',
            thumbnail: '/images/games/mastermind.svg',
            genres: ['Logic', 'Strategy'],
        },
        {
            title: 'Tower of Hanoi',
            slug: 'tower-of-hanoi',
            description: 'Classic algorithmic disk puzzle with 3 to 5 disks and optimal move tracking.',
            source: '/games/hanoi.html',
            thumbnail: '/images/games/hanoi.svg',
            genres: ['Logic', 'Puzzle'],
        },
        {
            title: 'Simon Sequence',
            slug: 'simon-sequence',
            description: 'Audio-visual memory pattern game using Web Audio tones and progressive speed rounds.',
            source: '/games/simon.html',
            thumbnail: '/images/games/simon.svg',
            genres: ['Memory', 'Casual'],
        },
        {
            title: 'Blackjack 21 Trainer',
            slug: 'blackjack-21-trainer',
            description: 'Practice card counting and 21 decision strategy with virtual points only (no real money).',
            source: '/games/blackjack.html',
            thumbnail: '/images/games/blackjack.svg',
            genres: ['Card', 'Strategy'],
        },
        {
            title: 'Solitaire Classic',
            slug: 'solitaire-classic',
            description: 'Ace-to-King foundation card sorting game with deck draw, waste pile, and full 52-card deal.',
            source: '/games/solitaire.html',
            thumbnail: '/images/games/solitaire.svg',
            genres: ['Card', 'Classic'],
        },
        {
            title: 'Tetris Blocks Pro',
            slug: 'tetris-blocks-pro',
            description: 'Full 7-tetromino block-stacking arcade game with rotation, line clearing, and mobile controls.',
            source: '/games/tetris.html',
            thumbnail: '/images/games/tetris.svg',
            genres: ['Arcade', 'Puzzle'],
        },
        {
            title: 'Space Defender',
            slug: 'space-defender',
            description: 'Defend against escalating alien wave formations with responsive mouse/touch steering and auto-fire.',
            source: '/games/spaceshooter.html',
            thumbnail: '/images/games/spaceshooter.svg',
            genres: ['Arcade', 'Action'],
        },
        {
            title: 'Pong Pro AI',
            slug: 'pong-pro-ai',
            description: 'Fast-paced classic table tennis against an adaptive AI opponent with angle spin physics.',
            source: '/games/pong.html',
            thumbnail: '/images/games/pong.svg',
            genres: ['Arcade', 'Sports'],
        },
    ];
    for (const g of GROVIA_HTML5_GAMES) {
        await Game.updateOne(
            { slug: g.slug },
            { $setOnInsert: g },
            { upsert: true }
        ).catch(() => {});
    }

    // One-time cleanup: remove all legacy seeded movies so AdminCP -> Movies -> AI Populate can curate fresh YouTube movies
    const { PlatformConfig } = require('../models');
    const globalCfg = await PlatformConfig.findOne({ key: 'global' }).lean().catch(() => null);
    if (!globalCfg?.sngineOptions?.legacy_movies_cleared_v1) {
        await Movie.deleteMany({}).catch(() => {});
        await PlatformConfig.updateOne(
            { key: 'global' },
            { $set: { 'sngineOptions.legacy_movies_cleared_v1': true } },
            { upsert: true }
        ).catch(() => {});
    }

    // One-time non-blocking AI movie population (20 diverse YouTube movies across genres) once deployed with AI key configured
    if (!globalCfg?.sngineOptions?.ai_movies_seeded_20_v1) {
        setImmediate(async () => {
            try {
                const existingCount = await Movie.countDocuments();
                if (existingCount >= 10) {
                    await PlatformConfig.updateOne({ key: 'global' }, { $set: { 'sngineOptions.ai_movies_seeded_20_v1': true } });
                    return;
                }
                const freshCfg = await PlatformConfig.findOne({ key: 'global' }).lean();
                const sng = freshCfg?.sngineOptions || {};
                const { generateTextWithProvider, getProviderConfig, cleanAiHyphens } = require('./aiProviders');
                const providerId = String(sng.ai_blogs_provider || sng.ai_posts_provider || 'gemini').toLowerCase();
                const provCfg = getProviderConfig(sng, providerId);
                if (!provCfg || !provCfg.apiKey) return;
                const claimed = await PlatformConfig.findOneAndUpdate(
                    { key: 'global', 'sngineOptions.ai_movies_seeded_20_v1': { $ne: true } },
                    { $set: { 'sngineOptions.ai_movies_seeded_20_v1': true } },
                    { new: true }
                ).lean();
                if (!claimed) return;
                const prompt = [
                    'Suggest exactly 20 real, engaging, publicly watchable full-length movies, acclaimed documentaries, Nollywood/African cinema classics, or classic open movies on YouTube across mixed genres (Action, Comedy, Drama, Sci-Fi, Documentary, Animation, Thriller, Adventure).',
                    'Every entry MUST have a real, well-known YouTube video URL (https://www.youtube.com/watch?v=VIDEO_ID).',
                    'Respond strictly as a JSON array inside {"title":"movies","content":"<JSON array>"} where each item has keys: title, description (2 engaging sentences, no hyphens or em dashes), youtube_url, release_year (number), duration_minutes (number), stars (string), genres (array of strings).',
                ].join(' ');
                const aiRes = await generateTextWithProvider({ sng, providerId, prompt, maxWords: 2200, isBlog: true });
                const rawCandidate = String(aiRes.generated_text || '').trim();
                const jsonMatch = rawCandidate.match(/\[[\s\S]*\]/);
                const items = JSON.parse(jsonMatch ? jsonMatch[0] : rawCandidate);
                if (!Array.isArray(items)) return;
                const extractYtId = (url) => {
                    const m = String(url || '').trim().match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
                    return m ? m[1] : '';
                };
                for (const it of items.slice(0, 20)) {
                    const ytId = extractYtId(it.youtube_url || it.source || it.url);
                    if (!ytId) continue;
                    const embedUrl = `https://www.youtube.com/embed/${ytId}`;
                    if (await Movie.exists({ source: embedUrl })) continue;
                    const mTitle = cleanAiHyphens(String(it.title || '').trim());
                    if (!mTitle) continue;
                    await Movie.create({
                        title: mTitle,
                        slug: mTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `movie-${ytId}`,
                        description: cleanAiHyphens(String(it.description || '').trim()),
                        source: embedUrl,
                        sourceType: 'youtube',
                        poster: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
                        cover: `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`,
                        stars: cleanAiHyphens(String(it.stars || '').trim()),
                        releaseYear: Number(it.release_year || new Date().getFullYear()),
                        duration: Math.max(10, Math.round(Number(it.duration_minutes || it.duration || 90))),
                        genres: Array.isArray(it.genres) && it.genres.length ? it.genres.map((g) => String(g).trim()).filter(Boolean) : ['Drama'],
                        isPaid: false,
                        price: 0,
                        views: 0,
                    }).catch(() => {});
                }
            } catch (err) {
                console.warn('[Seed] AI movie auto-populate warning:', err?.message || err);
            }
        });
    }

    if (authorId && demoUsers.length && await DatingProfile.countDocuments() === 0) {
        const datingRows = [founderUser, ...demoUsers].filter(Boolean).map((u) => ({
            userId: u._id,
            bio: u.bio || u.headline || 'Connecting with inspiring minds on Grovia.',
            gender: u.gender || 'other',
            lookingFor: 'all',
            minAge: 18,
            maxAge: 45,
            city: u.location || 'Lagos, Nigeria',
            photos: [{ url: u.avatarUrl || '/images/avatar/placeholder.jpg', order: 0 }],
            active: true,
        }));
        await DatingProfile.insertMany(datingRows).catch(() => {});
    }

    if (authorId && altUserId && await Merit.countDocuments() === 0) {
        await Merit.insertMany([
            {
                senderId: altUserId,
                recipientIds: [authorId],
                category: 'Community Builder',
                message: 'Thank you for leading Grovia and empowering students across campuses!',
            },
            {
                senderId: authorId,
                recipientIds: [altUserId],
                category: 'Helpful Mentor',
                message: 'Incredible full-stack engineering support and code reviews this week.',
            },
        ]).catch(() => {});
    }

    if (authorId && await Post.countDocuments({ type: 'reel' }) === 0) {
        await Post.insertMany([
            {
                authorId,
                type: 'reel',
                content: 'Day in the life building Grovia from Lagos — fast deploys, campus energy, and African tech magic! #GroviaReels #AfricaTech',
                hashtags: ['groviareels', 'africatech'],
                audience: 'public',
                media: [{ url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4', thumbUrl: '/images/post/3by2/01.jpg', mimeType: 'video/mp4' }],
                viewsCount: 245,
                likesCount: 18,
            },
            {
                authorId: altUserId,
                type: 'reel',
                content: '60-second UI/UX design tip for cleaner mobile apps #DesignTips #Grovia',
                hashtags: ['designtips', 'grovia'],
                audience: 'public',
                media: [{ url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4', thumbUrl: '/images/post/3by2/02.jpg', mimeType: 'video/mp4' }],
                viewsCount: 192,
                likesCount: 14,
            },
        ]).catch(() => {});
    }

    if (authorId && await Post.countDocuments({ type: 'video' }) === 0) {
        await Post.create({
            authorId,
            type: 'video',
            content: 'Full-Stack Architecture Walkthrough — Scaling Grovia on Node.js 22, MongoDB Atlas, and Cloudflare R2 #Engineering #Watch',
            hashtags: ['engineering', 'watch'],
            audience: 'public',
            media: [{ url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4', thumbUrl: '/images/events/02.jpg', mimeType: 'video/mp4' }],
            viewsCount: 410,
            likesCount: 31,
        }).catch(() => {});
    }

    // Do not auto-seed an active fake live stream on the admin account (real live streams start only when a host goes live).

    if (await SpamControl.countDocuments({ recordType: 'rule' }) === 0) {
        await SpamControl.insertMany([
            { recordType: 'rule', ruleKey: 'rapid_posts', title: 'Rapid Post Flood Protection', actionType: 'post', threshold: 10, windowMinutes: 5, enabled: true },
            { recordType: 'rule', ruleKey: 'mass_messages', title: 'Unsolicited Mass Messaging Limit', actionType: 'message', threshold: 25, windowMinutes: 10, enabled: true },
            { recordType: 'rule', ruleKey: 'friend_spam', title: 'Rapid Follow / Request Burst', actionType: 'follow', threshold: 30, windowMinutes: 10, enabled: true },
        ]);
    }
}

module.exports = { seedSngineDefaults };
