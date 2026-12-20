'use strict';

/**
 * Unified Grovia x Sngine v5.1 Domain Facade.
 * Coordinates all non-core domain traits (ads, affiliates, ai, announcements, birthdays,
 * blogs, courses, dating, developers, directory, events, forums, funding, games, gifts,
 * groups, jobs, live, market, merits, monetization, movies, offers, pages, payments,
 * points, pro packages, reviews, spam, stories, support, wallet).
 */
const models = require('../models');
const coreService = require('./sngineCoreService');
const adminService = require('./sngineAdminService');
const paystackService = require('./paystackService');
const translationService = require('./translationService');
const mediaService = require('./mediaService');

async function getDomainSummary() {
    const [
        pages, groups, events, jobs, courses, products,
        funding, offers, forums, blogs, movies, games,
        merits, tickets, apps,
    ] = await Promise.all([
        models.Page.countDocuments(),
        models.Group.countDocuments(),
        models.Event.countDocuments(),
        models.JobListing.countDocuments(),
        models.CourseListing.countDocuments(),
        models.MarketProduct.countDocuments(),
        models.FundingCampaign.countDocuments(),
        models.OfferListing.countDocuments(),
        models.Forum.countDocuments(),
        models.BlogPost.countDocuments(),
        models.Movie.countDocuments(),
        models.Game.countDocuments(),
        models.Merit.countDocuments(),
        models.SupportTicket.countDocuments(),
        models.DeveloperApp.countDocuments(),
    ]);
    return {
        pages, groups, events, jobs, courses, products,
        funding, offers, forums, blogs, movies, games,
        merits, tickets, apps,
    };
}

module.exports = {
    models,
    coreService,
    adminService,
    paystackService,
    translationService,
    mediaService,
    getDomainSummary,
};
