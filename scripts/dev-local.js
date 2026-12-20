const fs = require('fs');
const path = require('path');
const http = require('http');
const { MongoMemoryServer } = require('mongodb-memory-server');

async function startLocal() {
    const dbDir = path.join(__dirname, '..', '.local-mongo-data');
    fs.mkdirSync(dbDir, { recursive: true });

    console.log('[Local Dev] Starting local MongoDB instance...');
    const mongod = await MongoMemoryServer.create({
        binary: { version: '7.0.14' },
        instance: {
            dbName: 'social_local',
            launchTimeout: 30000,
        },
    });

    const uri = mongod.getUri('social_local');
    process.env.MONGODB_URI = uri;
    process.env.NODE_ENV = process.env.NODE_ENV || 'development';

    const { connectDB } = require('../config/db');
    const { seed } = require('./seed');
    const app = require('../app');
    const env = require('../config/env');

    await connectDB();
    await seed({ disconnectAfter: false });

    const server = http.createServer(app);
    server.listen(env.port, () => {
        console.log(`\n[Local Dev] Grovia full-stack server running locally at http://localhost:${env.port}`);
        console.log('[Local Dev] Super Admin: admin@mygrovia.com / megamisAma@#');
        console.log('[Local Dev] Moderator:   adaeze@mygrovia.com / Social@1234');
        console.log('[Local Dev] Editor:      tunde@mygrovia.com  / Social@1234\n');
    });

    const shutdown = async () => {
        server.close();
        await mongod.stop();
        process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
}

startLocal().catch((err) => {
    console.error('[Local Dev] Failed to start:', err);
    process.exit(1);
});
