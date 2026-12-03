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
