import mongoose from "mongoose";

const VaultEntrySchema = new mongoose.Schema(
  {
    service: {
      type: String,
      required: true,
      trim: true
    },
    category: {
      type: String,
      default: "",
      trim: true
    },
    url: {
      type: String,
      default: "",
      trim: true
    },
    username: {
      type: String,
      default: "",
      trim: true
    },
    encryptedPassword: {
      type: String,
      default: "",
      trim: true
    },
    memo: {
      type: String,
      default: "",
      trim: true
    },
    favorite: {
      type: Boolean,
      default: false
    },
    regdate: {
      type: Date,
      default: Date.now
    },
    moddate: {
      type: Date,
      default: Date.now
    }
  },
  {
    collection: "vault_entries",
    versionKey: false
  }
);

VaultEntrySchema.index({ service: 1 });
VaultEntrySchema.index({ category: 1 });
VaultEntrySchema.index({ moddate: -1 });
VaultEntrySchema.index({ favorite: -1 });

export const VaultEntryModel =
  mongoose.models.VaultEntry ?? mongoose.model("VaultEntry", VaultEntrySchema);
