const mongoose = require('mongoose');
const { Schema } = mongoose;

const jobListingSchema = new Schema({
    postId: { type: Schema.Types.ObjectId, ref: 'Post', default: null, index: true },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    pageId: { type: Schema.Types.ObjectId, ref: 'Page', default: null },
    title: { type: String, required: true, trim: true },
    description: { type: String, default: '' },
    category: { type: String, default: 'Technology', index: true },
    location: { type: String, default: 'Lagos, Nigeria' },
    salaryMinimum: { type: Number, default: 0 },
    salaryMaximum: { type: Number, default: 0 },
    currency: { type: String, default: 'NGN' },
    paySalaryPer: { type: String, enum: ['per_hour', 'per_day', 'per_week', 'per_month', 'per_year'], default: 'per_month' },
    jobType: { type: String, enum: ['full_time', 'part_time', 'internship', 'volunteer', 'contract', 'remote'], default: 'full_time' },
    coverImage: { type: String, default: '' },
    available: { type: Boolean, default: true, index: true },
    questions: [{
        type: { type: String, enum: ['free_text', 'yes_no_question', 'multiple_choice_question'], default: 'free_text' },
        title: { type: String, default: '' },
        choices: [{ type: String }],
    }],
    applications: [{
        userId: { type: Schema.Types.ObjectId, ref: 'User' },
        name: { type: String, default: '' },
        location: { type: String, default: '' },
        phone: { type: String, default: '' },
        email: { type: String, default: '' },
        workPlace: { type: String, default: '' },
        workPosition: { type: String, default: '' },
        workDescription: { type: String, default: '' },
        answers: [{ type: String }],
        cvUrl: { type: String, default: '' },
        appliedAt: { type: Date, default: Date.now },
    }],
}, { timestamps: true });

jobListingSchema.index({ title: 'text', description: 'text', location: 'text' });

module.exports = mongoose.model('JobListing', jobListingSchema);
