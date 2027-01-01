import type { Metadata } from '@app/types/metadata.types';
import type {
  DocumentAccessDiagnostics,
  PickerRegistration,
} from '@app/core/models/content-provider.types';
// Re-export Metadata from shared types for backward compatibility
export type { Metadata } from '@app/types/metadata.types';

// Principal-based identity types
export type PrincipalType = 'user' | 'group';

export interface Principal {
  principal_type: PrincipalType;
  provider: string;
  provider_id: string;
  display_name?: string; // Optional: server-managed response-only field
  email?: string;
}

export interface User extends Principal {
  principal_type: 'user';
  email: string;
  display_name: string;
}

export interface Group extends Principal {
  principal_type: 'group';
}

export interface Authorization {
  principal_type: PrincipalType;
  provider: string;
  provider_id: string;
  display_name?: string; // Optional: server-managed response-only field
  email?: string;
  role: 'reader' | 'writer' | 'owner';
}

export interface Document {
  id: string;
  /** Server-managed version, sent as If-Match when the whole object or a list in it is saved */
  version?: number;
  name: string;
  uri: string;
  description?: string;
  include_in_report?: boolean;
  timmy_enabled?: boolean;
  created_at: string;
  modified_at: string;
  metadata?: Metadata[];
  // Picker integration (#626)
  picker_registration?: PickerRegistration | null;
  access_status?: 'accessible' | 'pending_access' | 'auth_required' | 'unknown';
  access_diagnostics?: DocumentAccessDiagnostics | null;
  access_status_updated_at?: string | null;
}

export interface Repository {
  id: string;
  name: string;
  description?: string;
  type: 'git' | 'svn' | 'mercurial' | 'other';
  uri: string;
  parameters?: {
    refType: 'branch' | 'tag' | 'commit';
    refValue: string;
    subPath?: string;
  };
  include_in_report?: boolean;
  timmy_enabled?: boolean;
  created_at: string;
  modified_at: string;
  metadata?: Metadata[];
}

export interface Note {
  id: string;
  name: string;
  content: string;
  description?: string;
  include_in_report?: boolean;
  timmy_enabled?: boolean;
  created_at: string;
  modified_at: string;
  metadata?: Metadata[];
  /** True when the server attributes this note to an automation/service account. */
  auto_generated?: boolean;
}

export interface Asset {
  id: string;
  /** Server-managed version, sent as If-Match when the whole object or a list in it is saved */
  version?: number;
  name: string;
  description?: string;
  type: 'data' | 'hardware' | 'software' | 'infrastructure' | 'service' | 'personnel';
  criticality?: string | null;
  classification?: string[] | null;
  sensitivity?: string | null;
  include_in_report?: boolean;
  timmy_enabled?: boolean;
  created_at: string;
  modified_at: string;
  metadata?: Metadata[];
}

export interface CVSSScore {
  vector: string;
  score: number;
}

/**
 * SSVC decision outcomes, matching the `SSVCScore.decision` enum in the API
 * schema. Kept as a union rather than `string` so a score built here is
 * assignable to the generated ThreatInput payload type.
 */
export type SSVCDecision = 'Defer' | 'Scheduled' | 'Out-of-Cycle' | 'Immediate';

export interface SSVCScore {
  vector: string;
  decision: SSVCDecision;
  methodology: string;
}

export interface Threat {
  id: string;
  /** Server-managed version, sent as If-Match when the whole object or a list in it is saved */
  version?: number;
  threat_model_id: string;
  name: string;
  description?: string;
  created_at: string;
  modified_at: string;
  diagram_id?: string;
  cell_id?: string;
  severity?: string | null;
  score?: number;
  priority?: string | null;
  mitigated?: boolean;
  status?: string | null;
  mitigation?: string;
  threat_type: string[];
  asset_id?: string;
  issue_uri?: string;
  include_in_report?: boolean;
  timmy_enabled?: boolean;
  metadata?: Metadata[];
  cwe_id?: string[];
  cvss?: CVSSScore[];
  ssvc?: SSVCScore;
  /** True when the server attributes this threat to an automation/service account. */
  auto_generated?: boolean;
}

export interface ThreatModel {
  id: string;
  /** Server-managed version, sent as If-Match when the whole object or a list in it is saved */
  version?: number;
  name: string;
  description?: string;
  created_at: string;
  modified_at: string;
  owner: User;
  created_by: User;
  threat_model_framework: string;
  issue_uri?: string;
  status?: string | null;
  status_updated?: string;
  is_confidential?: boolean;
  authorization: Authorization[];
  metadata?: Metadata[];
  /**
   * Server-assigned, monotonically increasing integer, globally unique across all
   * threat models and immutable after creation. Never client-settable — the API's
   * ThreatModelInput has no alias property at all (#884).
   */
  readonly alias?: number;
  security_reviewer?: User | null;
  project_id?: string | null;
  documents?: Document[];
  repositories?: Repository[];
  diagrams?: import('./diagram.model').Diagram[];
  notes?: Note[];
  assets?: Asset[];
  threats?: Threat[];
}
