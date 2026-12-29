const mongoose = require('mongoose');

const guestDeviceSchema = new mongoose.Schema({
  deviceHash:       { type: String, required: true, unique: true, index: true },
  coursesGenerated: { type: Number, default: 0 },
  lastSeenAt:       { type: Date, default: Date.now },
}, { timestamps: true });

module.exports = mongoose.model('GuestDevice', guestDeviceSchema);
