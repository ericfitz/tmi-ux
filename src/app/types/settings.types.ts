/**
 * Settings Type Definitions
 *
 * Types for system settings managed through the /admin/settings API
 */

export type SettingType = 'string' | 'int' | 'float' | 'bool' | 'json';

export type SettingSource = 'database' | 'config' | 'environment' | 'vault';

/** seeded: registry default written at first boot; explicit: deliberately set by an operator. */
export type SettingOrigin = 'seeded' | 'explicit';

/**
 * System setting returned from the API
 */
export interface SystemSetting {
  key: string;
  value: string;
  type: SettingType;
  description?: string;
  modified_at?: string;
  modified_by?: string;
  source?: SettingSource;
  /** How the database row came to exist; absent when the setting has no database row. */
  origin?: SettingOrigin;
  read_only?: boolean;
}

/**
 * Request body for creating or updating a system setting
 */
export interface SystemSettingUpdate {
  value: string;
  type: SettingType;
  description?: string;
}

/**
 * Result of POST /admin/settings/reencrypt
 */
export interface SettingsReencryptResult {
  /** Number of settings successfully re-encrypted */
  reencrypted: number;
  /** Settings that failed re-encryption */
  errors: {
    key: string;
    error: string;
  }[];
  /** Total number of settings processed */
  total: number;
}

/**
 * Extended system setting with inline editing state
 */
export interface EditableSystemSetting extends SystemSetting {
  editing: boolean;
  saving: boolean;
  editValues?: {
    value: string;
    description: string;
  };
}
