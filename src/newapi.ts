import { config, gatewayUrl } from "./config";

export class GatewayError extends Error {
	constructor(
		public code: string,
		public status = 502,
		public retryable = false,
	) {
		super(code);
	}
}
export interface RemoteUser {
	id: number;
	username: string;
	role: number;
	status: number;
	quota: number;
}
export async function adminRequest<T>(
	path: string,
	method = "GET",
	body?: unknown,
): Promise<T> {
	if (!config.gatewayBase || !config.adminToken)
		throw new GatewayError("gateway_not_configured", 503);
	let base: string;
	try {
		base = gatewayUrl(config.gatewayBase);
	} catch {
		throw new GatewayError("gateway_url_invalid", 503);
	}
	let response: Response;
	try {
		response = await fetch(`${base}${path}`, {
			method,
			redirect: "error",
			headers: {
				authorization: `Bearer ${config.adminToken}`,
				"content-type": "application/json",
			},
			body: body === undefined ? undefined : JSON.stringify(body),
			signal: AbortSignal.timeout(config.timeout),
		});
	} catch {
		throw new GatewayError("gateway_unavailable", 503, true);
	}
	// Upstream messages may contain request data; never relay or log arbitrary bodies.
	const payload = (await response.json().catch(() => null)) as {
		success?: boolean;
		data?: T;
		code?: string;
	} | null;
	const code =
		payload?.code || (payload?.data as { code?: string } | undefined)?.code;
	if (
		(typeof code === "string" && code.startsWith("SECURITY_")) ||
		code === "AUTH_SESSION_REQUIRED"
	)
		throw new GatewayError("verification_required", 409);
	if (!response.ok || payload?.success !== true) {
		if (response.status === 401 || response.status === 403)
			throw new GatewayError("gateway_admin_denied", 502);
		throw new GatewayError(
			"gateway_request_failed",
			502,
			response.status >= 500 || response.status === 429,
		);
	}
	return payload.data as T;
}
export interface ProbeResult {
	authOk: boolean;
	code: string | null;
}
/**
 * Non-throwing write-capability probe for the administrator token. Reaching
 * controller-level business errors proves the scope grant; only transport,
 * credential or access-token rule failures report authOk=false. A
 * SECURITY_* rejection means the scope passed but a step-up proof is needed.
 */
export async function adminProbe(
	path: string,
	body: unknown,
): Promise<ProbeResult> {
	if (!config.gatewayBase || !config.adminToken)
		return { authOk: false, code: "gateway_not_configured" };
	let base: string;
	try {
		base = gatewayUrl(config.gatewayBase);
	} catch {
		return { authOk: false, code: "gateway_url_invalid" };
	}
	try {
		const response = await fetch(`${base}${path}`, {
			method: "POST",
			redirect: "error",
			headers: {
				authorization: `Bearer ${config.adminToken}`,
				"content-type": "application/json",
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(config.timeout),
		});
		const payload = (await response.json().catch(() => null)) as {
			code?: string;
			data?: { code?: string };
		} | null;
		const code =
			(typeof payload?.code === "string" && payload.code) ||
			(typeof payload?.data?.code === "string" && payload.data.code) ||
			null;
		if (response.status === 401)
			return { authOk: false, code: code ?? "gateway_admin_unauthorized" };
		if (response.status === 403) {
			if (code?.startsWith("SECURITY_")) return { authOk: true, code };
			if (
				code === "ACCESS_TOKEN_SCOPE_DENIED" ||
				code === "ACCESS_TOKEN_ROUTE_UNDECLARED" ||
				code === "AUTH_SESSION_REQUIRED"
			)
				return { authOk: false, code };
			return { authOk: false, code: code ?? "gateway_admin_denied" };
		}
		if (!response.ok) return { authOk: false, code: code ?? "gateway_request_failed" };
		return { authOk: true, code };
	} catch {
		return { authOk: false, code: "gateway_unavailable" };
	}
}
export async function remoteUser(id: number) {
	const user = await adminRequest<RemoteUser>(`/api/user/${id}`);
	if (
		!user ||
		user.id !== id ||
		typeof user.username !== "string" ||
		user.role !== 1 ||
		![1, 2].includes(user.status)
	)
		throw new GatewayError("gateway_user_mismatch", 409);
	return user;
}
export interface RemoteToken {
	id: number;
	name: string;
	status: number;
	remain_quota: number;
	used_quota: number;
	unlimited_quota: boolean;
	expired_time: number;
	group: string;
	model_limits_enabled: boolean;
	model_limits: string;
	allow_ips: string | null;
	cross_group_retry: boolean;
	allow_user_quota_query: boolean;
}
/** Exact-name lookup so a retried provision reuses an already-created key. */
export async function findToken(name: string): Promise<RemoteToken | null> {
	const list = await adminRequest<{ items: RemoteToken[] }>(
		`/api/token/search?keyword=${encodeURIComponent(name)}`,
	);
	if (!Array.isArray(list?.items))
		throw new GatewayError("gateway_invalid_response");
	const exact = list.items.filter((t) => t.name === name);
	if (exact.length > 1) throw new GatewayError("gateway_token_ambiguous", 409);
	return exact.length ? exact[0] : null;
}
/**
 * Administrator-owned API key used as a per-user wallet. AddToken always binds
 * the new key to the PAT owner (the administrator), so every key lives under
 * the admin account and its RemainQuota is the individual budget. The create
 * response carries no id, so we resolve it back through an exact-name search.
 */
export async function createToken(
	name: string,
	remainQuota: number,
): Promise<RemoteToken> {
	await adminRequest("/api/token/", "POST", {
		name,
		remain_quota: remainQuota,
		unlimited_quota: false,
		expired_time: -1,
		group: "",
		model_limits_enabled: config.defaultModelLimits.length > 0,
		model_limits: config.defaultModelLimits.join(","),
		allow_ips: "",
		status: 1,
		cross_group_retry: false,
		// new-api treats an omitted field as true on create, which would let the
		// key owner query the admin-owned shared pool balance through the key.
		allow_user_quota_query: false,
	});
	const list = await adminRequest<{ items: RemoteToken[] }>(
		`/api/token/search?keyword=${encodeURIComponent(name)}`,
	);
	if (!Array.isArray(list?.items))
		throw new GatewayError("gateway_invalid_response");
	const exact = list.items.filter((t) => t.name === name);
	if (exact.length !== 1 || !Number.isSafeInteger(exact[0].id))
		throw new GatewayError("gateway_token_ambiguous", 409);
	return exact[0];
}
export async function revealTokenKey(id: number): Promise<string> {
	const data = await adminRequest<{ key?: string }>(
		`/api/token/${id}/key`,
		"POST",
	);
	if (
		typeof data?.key !== "string" ||
		!data.key ||
		data.key === "sk-" ||
		data.key.length > 509 ||
		!/^[A-Za-z0-9_-]+$/.test(data.key)
	)
		throw new GatewayError("gateway_token_key_invalid", 409);
	// new-api returns the stored key without the client-facing sk- prefix.
	return data.key.startsWith("sk-") ? data.key : `sk-${data.key}`;
}
export async function remoteToken(id: number): Promise<RemoteToken> {
	const token = await adminRequest<RemoteToken>(`/api/token/${id}`);
	// The top-up writes this whole row back, so every mutable field must be
	// present and typed; a partial read is refused instead of silently zeroed.
	if (
		!token ||
		token.id !== id ||
		typeof token.name !== "string" ||
		!Number.isSafeInteger(token.remain_quota) ||
		![1, 2, 3, 4].includes(token.status) ||
		typeof token.unlimited_quota !== "boolean" ||
		!Number.isSafeInteger(token.expired_time) ||
		typeof token.group !== "string" ||
		typeof token.model_limits_enabled !== "boolean" ||
		typeof token.model_limits !== "string" ||
		!(token.allow_ips === null || typeof token.allow_ips === "string") ||
		typeof token.cross_group_retry !== "boolean" ||
		typeof token.allow_user_quota_query !== "boolean"
	)
		throw new GatewayError("gateway_token_mismatch", 409);
	return token;
}
export async function setTokenStatus(id: number, status: number) {
	return adminRequest<RemoteToken>("/api/token/?status_only=1", "PUT", {
		id,
		status,
	});
}
/**
 * Raise a key's wallet by addQuota. UpdateToken's full-update branch copies
 * every field from the request onto the row, so we echo back the freshly read
 * name, expiry, group, limits and flags unchanged and mutate only
 * remain_quota — top-ups must never clear restrictions set out-of-band.
 * The upstream controller refuses to enable an exhausted key while its
 * stored balance is still zero, so the key keeps its status during the funded
 * write and is switched back on only afterwards.
 */
export async function topUpToken(
	id: number,
	addQuota: number,
): Promise<RemoteToken> {
	if (!Number.isSafeInteger(addQuota) || addQuota <= 0)
		throw new GatewayError("invalid_topup_amount", 400);
	const token = await remoteToken(id);
	const remain = token.remain_quota + addQuota;
	if (!Number.isSafeInteger(remain))
		throw new GatewayError("invalid_topup_amount", 400);
	await adminRequest("/api/token/", "PUT", {
		id: token.id,
		name: token.name,
		remain_quota: remain,
		unlimited_quota: token.unlimited_quota,
		expired_time: token.expired_time,
		group: token.group,
		model_limits_enabled: token.model_limits_enabled,
		model_limits: token.model_limits,
		allow_ips: token.allow_ips ?? "",
		status: token.status,
		cross_group_retry: token.cross_group_retry,
		allow_user_quota_query: token.allow_user_quota_query,
	});
	if (token.status === 4) await setTokenStatus(token.id, 1);
	return remoteToken(id);
}
/**
 * Update only model_limits_enabled and model_limits on a token, echoing all
 * other fields back unchanged so quota, group, expiry, and allow_ips stay intact.
 */
export async function updateTokenModels(
	id: number,
	models: string[],
): Promise<RemoteToken> {
	const normalized = [...new Set(models.map((m) => m.trim()).filter(Boolean))];
	const token = await remoteToken(id);
	await adminRequest("/api/token/", "PUT", {
		id: token.id,
		name: token.name,
		remain_quota: token.remain_quota,
		unlimited_quota: token.unlimited_quota,
		expired_time: token.expired_time,
		group: token.group,
		model_limits_enabled: normalized.length > 0,
		model_limits: normalized.join(","),
		allow_ips: token.allow_ips ?? "",
		status: token.status,
		cross_group_retry: token.cross_group_retry,
		allow_user_quota_query: token.allow_user_quota_query,
	});
	return remoteToken(id);
}
/** Administrator account behind the PAT; used to read and fund the shared pool. */
export async function adminSelf() {
	return adminRequest<{ id: number; quota: number }>("/api/user/self");
}
export async function addToAdminPool(adminId: number, quota: number) {
	return adminRequest("/api/user/manage", "POST", {
		id: adminId,
		action: "add_quota",
		mode: "add",
		value: quota,
	});
}
export async function modelList(key: string) {
	let base: string;
	try {
		base = gatewayUrl(config.gatewayBase);
	} catch {
		throw new GatewayError("gateway_url_invalid", 503);
	}
	let response: Response;
	try {
		response = await fetch(`${base}/v1/models`, {
			redirect: "error",
			headers: { authorization: `Bearer ${key}` },
			signal: AbortSignal.timeout(config.timeout),
		});
	} catch {
		throw new GatewayError("gateway_unavailable", 503, true);
	}
	if (response.status === 401 || response.status === 403)
		throw new GatewayError("model_key_invalid", 409);
	if (!response.ok) throw new GatewayError("models_unavailable", 503, true);
	const body = (await response.json().catch(() => null)) as {
		data?: { id?: unknown }[];
	} | null;
	if (!Array.isArray(body?.data))
		throw new GatewayError("models_invalid_response");
	return [
		...new Set(
			body.data
				.map((m) => m.id)
				.filter((id): id is string => typeof id === "string" && !!id.trim()),
		),
	].map((id) => ({ id, name: id }));
}
