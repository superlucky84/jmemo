export type VaultEntryId = string;

export type VaultEntry = {
  _id: VaultEntryId;
  service: string;
  category: string;
  url: string;
  username: string;
  encryptedPassword: string;
  memo: string;
  favorite: boolean;
  regdate: string;
  moddate: string;
};

export type VaultEntryInput = {
  service: string;
  category?: string;
  url?: string;
  username?: string;
  encryptedPassword?: string;
  memo?: string;
  favorite?: boolean;
};

export type VaultEntryUpdateInput = {
  id: VaultEntryId;
  service?: string;
  category?: string;
  url?: string;
  username?: string;
  encryptedPassword?: string;
  memo?: string;
  favorite?: boolean;
};
