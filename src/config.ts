const secret = process.env.APP_SECRET ?? "";
if (secret.length < 32)
	throw new Error("APP_SECRET must contain at least 32 characters");
if (process.env.NODE_ENV === "production") {
	const base = new URL(process.env.BASE_URL || "http://localhost");
	if (base.protocol !== "https:")
		throw new Error("Production BASE_URL requires HTTPS");
	if ((process.env.CREDENTIAL_ENCRYPTION_SECRET ?? "").length < 32)
		throw new Error(
			"Production requires an independent CREDENTIAL_ENCRYPTION_SECRET (32+ characters)",
		);
	if (process.env.ALLOW_INSECURE_GATEWAY === "1")
		throw new Error("ALLOW_INSECURE_GATEWAY is not allowed in production");
}

export const config = {
	secret,
	encryptionSecret: process.env.CREDENTIAL_ENCRYPTION_SECRET || secret,
	gatewayBase: (process.env.NEWAPI_BASE_URL ?? "").trim().replace(/\/+$/, ""),
	clientBase: (
		process.env.NEWAPI_CLIENT_BASE_URL ||
		process.env.NEWAPI_BASE_URL ||
		""
	)
		.trim()
		.replace(/\/+$/, ""),
	adminToken: (process.env.NEWAPI_ADMIN_TOKEN ?? "").trim(),
	timeout: Number(process.env.NEWAPI_TIMEOUT_MS ?? 15000),
	quotaPerUnit: Number(process.env.NEWAPI_QUOTA_PER_UNIT ?? 500000),
	observeTtl: Number(process.env.GATEWAY_OBSERVE_TTL_MS ?? 15000),
	// New-api quota units granted to a key at creation; 0 means the admin must
	// top up before the user can spend. Kept separate from the shared pool.
	keyInitialQuota: Number(process.env.NEWAPI_KEY_INITIAL_QUOTA ?? 0),
	defaultModelLimits: (process.env.NEWAPI_DEFAULT_MODEL_LIMITS ?? "")
		.split(/[,\n]/)
		.map((item) => item.trim())
		.filter(Boolean),
	allowHttp: process.env.ALLOW_INSECURE_GATEWAY === "1",
};
if (
	!Number.isSafeInteger(config.timeout) ||
	config.timeout < 100 ||
	config.timeout > 120000
)
	throw new Error("NEWAPI_TIMEOUT_MS must be 100..120000");
if (!Number.isSafeInteger(config.quotaPerUnit) || config.quotaPerUnit <= 0)
	throw new Error("NEWAPI_QUOTA_PER_UNIT must be a positive safe integer");
if (
	!Number.isSafeInteger(config.observeTtl) ||
	config.observeTtl < 0 ||
	config.observeTtl > 60000
)
	throw new Error("GATEWAY_OBSERVE_TTL_MS must be 0..60000");
if (
	!Number.isSafeInteger(config.keyInitialQuota) ||
	config.keyInitialQuota < 0
)
	throw new Error("NEWAPI_KEY_INITIAL_QUOTA must be a non-negative integer");

export function gatewayUrl(base: string): string {
	const url = new URL(base);
	if (
		url.username ||
		url.password ||
		url.search ||
		url.hash ||
		!["https:", "http:"].includes(url.protocol)
	)
		throw new Error("Invalid gateway URL");
	if (
		url.protocol === "http:" &&
		!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
		!config.allowHttp
	)
		throw new Error(
			"Gateway requires HTTPS (ALLOW_INSECURE_GATEWAY=1 is development-only)",
		);
	return url.href.replace(/\/+$/, "");
}

export function modelBase(): string {
	const base = gatewayUrl(config.clientBase);
	return base.endsWith("/v1") ? base : `${base}/v1`;
}
