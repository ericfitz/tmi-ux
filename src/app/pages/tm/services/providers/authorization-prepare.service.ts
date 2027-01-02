import { Injectable } from '@angular/core';
import { Authorization } from '../../models/threat-model.model';
import { ProviderAdapterService } from './provider-adapter.service';
import { LoggerService } from '@app/core/services/logger.service';

/**
 * Reason an authorization cannot be submitted
 */
export type AuthorizationIssueCode = 'missing_subject' | 'unsupported_principal_type';

/**
 * A validation problem found on a single authorization entry
 */
export interface AuthorizationIssue {
  /** Index of the offending entry in the array that was checked */
  index: number;
  /** Machine-readable reason, for mapping to a localized message */
  code: AuthorizationIssueCode;
  /** Developer-facing description of the problem */
  message: string;
}

/**
 * Service that prepares Authorization objects for API submission.
 * Handles subject field parsing, provider transformation, and validation.
 */
@Injectable({
  providedIn: 'root',
})
export class AuthorizationPrepareService {
  /**
   * Simple email validation regex
   * Matches basic email format: user@domain.tld
   */
  private readonly EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  constructor(
    private providerAdapter: ProviderAdapterService,
    private logger: LoggerService,
  ) {}

  /**
   * Prepare authorizations for API submission
   * Applies the following transformations:
   * 1. Parse subject field into provider_id and/or email
   * 2. Transform provider IDs (e.g., tmi → *)
   * 3. Validate authorization objects
   *
   * @param authorizations - Array of authorizations from the UI
   * @returns Array of authorizations ready for API submission
   */
  prepareForApi(authorizations: Authorization[]): Authorization[] {
    return authorizations.map(auth => {
      const prepared = this.toApiAuthorization(auth);

      // Validate (log warnings for invalid entries)
      const validationError = this.validate(prepared);
      if (validationError) {
        this.logger.warn(`Invalid authorization: ${validationError}`, prepared);
      }

      return prepared;
    });
  }

  /**
   * Find validation problems in a set of UI authorizations, checked in exactly the
   * shape they would be submitted in. Unlike prepareForApi, this logs nothing, so
   * callers can use it to gate a save without emitting spurious warnings.
   *
   * @param authorizations - Array of authorizations from the UI
   * @returns One issue per offending entry, indexed against the input array
   */
  findIssues(authorizations: Authorization[]): AuthorizationIssue[] {
    const issues: AuthorizationIssue[] = [];

    authorizations.forEach((auth, index) => {
      // Principal-type rules are keyed by UI provider id, so check against the
      // untransformed provider rather than the one bound for the API
      const issue = this.check(this.toApiAuthorization(auth), auth.provider);
      if (issue) {
        issues.push({ index, ...issue });
      }
    });

    return issues;
  }

  /**
   * Convert a single UI authorization into its API submission shape
   *
   * @param auth - Authorization from the UI, possibly carrying a temporary _subject
   * @returns Authorization with subject parsed, provider transformed, temp fields stripped
   */
  private toApiAuthorization(auth: Authorization): Authorization {
    // Extract subject from temporary field if it exists
    interface AuthorizationWithSubject extends Authorization {
      _subject?: string;
      _providerIdStale?: boolean;
      display_name?: string;
    }
    const authWithSubject = auth as AuthorizationWithSubject;
    const subject = authWithSubject._subject || auth.email || auth.provider_id || '';

    const identity = this.resolveIdentity(auth, subject);

    // Create prepared authorization with transformed values
    const prepared: Authorization = {
      ...auth,
      provider: this.providerAdapter.transformProviderForApi(auth.provider),
      provider_id: identity.provider_id,
      email: identity.email,
    };

    // Remove temporary _subject field if it exists
    const preparedWithSubject = prepared as AuthorizationWithSubject;
    delete preparedWithSubject._subject;
    delete preparedWithSubject._providerIdStale;

    // Remove read-only display_name field (server-managed response-only field)
    delete preparedWithSubject.display_name;

    return prepared;
  }

  /**
   * Resolve the identity a row names, in submission shape.
   *
   * A saved row carries the identity the server assigned it (provider_id is the
   * provider's own id, not necessarily the email the subject field displays), so
   * that identity is kept while the subject still names it. Otherwise the subject
   * is parsed. An owner taken from a row must be resolved by this too, or ownership could
   * go to someone the saved row does not name.
   *
   * @param auth - The authorization row as it was loaded or last edited
   * @param subject - The value shown in the row's subject field
   * @returns provider_id and email
   */
  resolveIdentity(
    auth: Authorization & { _providerIdStale?: boolean },
    subject: string,
  ): { provider_id: string; email: string | undefined } {
    const trimmed = subject.trim();
    const parsed = this.parseSubject(trimmed, auth.provider, auth.principal_type);
    const unchanged =
      trimmed === (auth.email ?? '').trim() || trimmed === (auth.provider_id ?? '').trim();
    const storedId = auth._providerIdStale ? '' : auth.provider_id?.trim();

    if (unchanged && storedId) {
      return { provider_id: storedId, email: auth.email?.trim() || parsed.email };
    }
    return parsed;
  }

  /**
   * Parse subject field into provider_id and email based on business rules
   *
   * Rules:
   * 1. If provider is "tmi" OR principal_type is "group": treat as provider_id
   * 2. Else if subject matches email regex: treat as email, and as provider_id, which the
   *    API requires and resolves to the user with that email
   * 3. Else: treat as provider_id
   *
   * @param subject - The subject value entered by the user
   * @param provider - The selected provider
   * @param principalType - The principal type (user or group)
   * @returns Parsed provider_id and email fields
   */
  parseSubject(
    subject: string,
    provider: string,
    principalType: 'user' | 'group',
  ): {
    provider_id: string;
    email: string | undefined;
  } {
    const trimmedSubject = subject.trim();

    // Rule 1: If provider is "tmi" OR principal_type is "group", treat as provider_id
    if (provider === 'tmi' || principalType === 'group') {
      return { provider_id: trimmedSubject, email: undefined };
    }

    // Rule 2: If subject matches email regex, treat as email
    if (this.EMAIL_REGEX.test(trimmedSubject)) {
      return { provider_id: trimmedSubject, email: trimmedSubject };
    }

    // Rule 3: Otherwise treat as provider_id
    return { provider_id: trimmedSubject, email: undefined };
  }

  /**
   * Validate an authorization object
   *
   * @param authorization - The authorization to validate
   * @returns Error message if invalid, null if valid
   */
  validate(authorization: Authorization): string | null {
    return this.check(authorization)?.message ?? null;
  }

  /**
   * Check an authorization object, returning the reason it is invalid
   *
   * @param authorization - The authorization to check, in API submission shape
   * @param uiProvider - Provider id as selected in the UI; principal-type rules are
   *   keyed by UI provider id, which transformProviderForApi may have rewritten.
   *   Defaults to the authorization's own provider.
   * @returns Issue code and message if invalid, null if valid
   */
  private check(
    authorization: Authorization,
    uiProvider: string = authorization.provider,
  ): Omit<AuthorizationIssue, 'index'> | null {
    // Check if provider supports the principal type
    if (!this.providerAdapter.isValidForPrincipalType(uiProvider, authorization.principal_type)) {
      return {
        code: 'unsupported_principal_type',
        message: `Provider "${uiProvider}" does not support "${authorization.principal_type}" principals`,
      };
    }

    // Check if provider_id is provided (required field)
    if (!authorization.provider_id?.trim() && !authorization.email?.trim()) {
      return { code: 'missing_subject', message: 'Either provider_id or email is required' };
    }

    // Validation passed
    return null;
  }
}
