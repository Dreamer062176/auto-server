/**
 * Response envelope required by the Cline client.
 *
 * Verified against sdk/packages/core/src/auth/cline.ts:
 *   requireClineTokenResponse() expects { success: true, data: {...} }
 * and parseOAuthError() reads { error, message } / plain-text bodies on 4xx.
 */

export function ok(data: unknown): Response {
	return Response.json({ success: true, data });
}

export function fail(
	status: number,
	error: string,
	message?: string,
): Response {
	return Response.json(
		{ success: false, error, message: message ?? error },
		{
			status,
			headers: { "x-request-id": crypto.randomUUID() },
		},
	);
}

/**
 * IMPORTANT status-code discipline (contract of getValidClineCredentials):
 *  - 400/401 with invalid_grant|invalid_token  => client logs the user out (token truly dead)
 *  - 5xx                                        => client keeps credentials and retries
 * Never return 401 for transient server problems.
 */
