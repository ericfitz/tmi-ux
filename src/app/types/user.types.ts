/**
 * User type definitions
 * Re-exports generated types and defines client-side filter types
 */
import { components, operations } from '@app/generated/api-types';

/** Admin user object with enriched data */
export type AdminUser = components['schemas']['AdminUser'];

/** Response from list admin users endpoint */
export type ListAdminUsersResponse = components['schemas']['AdminUserListResponse'];

/** Request to create an automation account */
// direct_write has `default: false` in the spec, which openapi-typescript renders as required;
// the server treats an omitted field as false, so it is optional here.
export type CreateAutomationAccountRequest = Omit<
  components['schemas']['CreateAutomationAccountRequest'],
  'direct_write'
> & { direct_write?: boolean };

/** Response from creating an automation account (includes user + credential) */
export type CreateAutomationAccountResponse =
  components['schemas']['CreateAutomationAccountResponse'];

/** Response from the admin list-user-identities endpoint (primary + linked sign-in identities) */
export type AdminUserIdentitiesResponse = components['schemas']['AdminUserIdentitiesResponse'];

/** Response from the SAML user lookup endpoint (same-provider autocomplete) */
export type SAMLUsersResponse =
  operations['listSAMLUsers']['responses']['200']['content']['application/json'];

/** A single user entry returned by the SAML user lookup endpoint */
export type SAMLUser = SAMLUsersResponse['users'][number];

/**
 * Filter parameters for listing admin users (client-side convenience type)
 */
export interface AdminUserFilter {
  /** Filter by OAuth/SAML provider */
  provider?: string;
  /** Filter by email (case-insensitive substring match) */
  email?: string;
  /** Filter by name (case-insensitive substring match) */
  name?: string;
  /** Filter by automation account status */
  automation?: boolean;
  /** Filter users created after this timestamp (RFC3339) */
  created_after?: string;
  /** Filter users created before this timestamp (RFC3339) */
  created_before?: string;
  /** Filter users who logged in after this timestamp (RFC3339) */
  last_login_after?: string;
  /** Filter users who logged in before this timestamp (RFC3339) */
  last_login_before?: string;
  /** Maximum number of results to return */
  limit?: number;
  /** Number of results to skip */
  offset?: number;
  /** Sort field */
  sort_by?: 'created_at' | 'last_login' | 'email' | 'name';
  /** Sort order */
  sort_order?: 'asc' | 'desc';
}
