import { randomBytes } from "node:crypto";
import { config, modelBase } from "./config";
import {
	db,
	disableUserAndRevokeSessions,
	findUserById,
	nowIso,
	setUserStatus,
} from "./db";
import {
	audit,
	bindingFor,
	finishOperation,
	getOperation,
	operationFor,
	operationsFor,
	updateBinding,
	type Operation,
} from "./gateway-store";
import {
	adminProbe,
	adminRequest,
	adminSelf,
	addToAdminPool,
	createToken,
	findToken,
	GatewayError,
	modelList,
	remoteToken,
	remoteUser,
	updateTokenModels,
	revealTokenKey,
	setTokenStatus,
	topUpToken,
} from "./newapi";
import { seal, unseal } from "./vault";

export const gatewayConfigured = () =>
	!!(config.gatewayBase && config.adminToken);
// Short TTL caches: billing and credential routes call new-api on every
// request; the TTL bounds staleness while absorbing account-page fan-out.
export interface ObservedState {
	kind: "token" | "user";
	id: number;
	name: string;
	status: number;
	quota: number;
}
const observeCache = new Map<string, { at: number; state: ObservedState }>();
const modelsCache = new Map<string, { at: number; models: { id: string; name: string }[] }>();
export function invalidateUserCache(userId: string) {
	observeCache.delete(userId);
	modelsCache.delete(userId);
}
export function publicBinding(userId: string) {
	const b = bindingFor(userId);
	return {
		state: b.state,
		remoteUserId: b.remote_id,
		tokenId: b.token_id,
		tokenName: b.token_name,
		username: b.username,
		hasKey: !!b.key_cipher,
		version: b.version,
		ownershipConfirmed: !!b.confirmed_at,
		observedStatus: b.observed_status,
		observedAt: b.observed_at,
		migrationNote: b.migration_note,
		configured: gatewayConfigured(),
	};
}
export async function checkConnection() {
	await adminRequest("/api/user/?p=1&page_size=1");
	await adminRequest(
		"/api/log/?p=1&page_size=1&type=2&username=__auth_probe__",
	);
	// Per-key wallet model needs the api_key scopes; a list call confirms the
	// grant without side effects before any token is created.
	await adminRequest("/api/token/?p=1&page_size=1");
	// Nonexistent user id -1: reaching controller validation proves the
	// user:write grant without side effects on any real account.
	const write = await adminProbe("/api/user/manage", {
		id: -1,
		action: "enable",
	});
	return {
		configured: true,
		readChecksPassed: true,
		writeChecksPassed: write.authOk,
		writeCheckCode: write.code,
		checkedAt: nowIso(),
		base: config.gatewayBase,
		clientBase: config.clientBase,
	};
}
export async function observe(userId: string, fresh = false): Promise<ObservedState> {
	const b = bindingFor(userId);
	const isToken = !!b.token_id;
	if (!isToken && !b.remote_id)
		throw new GatewayError("gateway_user_not_linked", 409);
	const targetId = isToken ? b.token_id! : b.remote_id!;
	const cached = observeCache.get(userId);
	if (!fresh && cached && Date.now() - cached.at < config.observeTtl) {
		if (isToken && b.token_name && cached.state.name !== b.token_name)
			throw new GatewayError("gateway_token_mismatch", 409);
		if (!isToken && b.username && cached.state.name !== b.username)
			throw new GatewayError("gateway_user_mismatch", 409);
		return cached.state;
	}
	let state: ObservedState;
	if (isToken) {
		const token = await remoteToken(targetId);
		if (b.token_name && token.name !== b.token_name)
			throw new GatewayError("gateway_token_mismatch", 409);
		state = {
			kind: "token",
			id: token.id,
			name: token.name,
			status: token.status,
			quota: token.remain_quota,
		};
	} else {
		const remote = await remoteUser(targetId);
		if (b.username && remote.username !== b.username)
			throw new GatewayError("gateway_user_mismatch", 409);
		state = {
			kind: "user",
			id: remote.id,
			name: remote.username,
			status: remote.status,
			quota: remote.quota,
		};
	}
	observeCache.set(userId, { at: Date.now(), state });
	updateBinding(userId, {
		observed_status: state.status,
		observed_at: nowIso(),
	});
	return state;
}
export async function bindGateway(
	userId: string,
	actor: string,
	input: { remoteId: number; key: string; confirmed: boolean; base?: string },
) {
	bindingFor(userId);
	if (
		db
			.query(
				"SELECT id FROM gateway_operations WHERE user_id=? AND lease_until>?",
			)
			.get(userId, Date.now())
	)
		throw new GatewayError("gateway_operation_in_progress", 409);
	if (
		input.base &&
		![config.gatewayBase, config.clientBase].includes(
			input.base.replace(/\/+$/, ""),
		)
	)
		throw new GatewayError("different_gateway_requires_migration", 409);
	if (!Number.isSafeInteger(input.remoteId) || input.remoteId < 1)
		throw new GatewayError("invalid_remote_user_id", 400);
	if (
		input.key &&
		(!input.confirmed || !input.key.startsWith("sk-") || input.key.length > 512)
	)
		throw new GatewayError("key_ownership_confirmation_required", 400);
	const remote = await remoteUser(input.remoteId);
	if (
		bindingFor(userId).username &&
		bindingFor(userId).username !== remote.username
	)
		throw new GatewayError("migration_username_mismatch", 409);
	if (input.key) await modelList(input.key);
	db.transaction(() => {
		if (
			db
				.query(
					"SELECT id FROM gateway_operations WHERE user_id=? AND lease_until>?",
				)
				.get(userId, Date.now())
		)
			throw new GatewayError("gateway_operation_in_progress", 409);
		if (
			db
				.query(
					"SELECT user_id FROM gateway_bindings WHERE remote_id=? AND user_id<>?",
				)
				.get(input.remoteId, userId)
		)
			throw new GatewayError("gateway_user_already_linked", 409);
		updateBinding(userId, {
			remote_id: remote.id,
			username: remote.username,
			key_cipher: input.key ? seal(input.key, userId) : null,
			confirmed_by: input.key ? actor : null,
			confirmed_at: input.key ? nowIso() : null,
			version: bindingFor(userId).version + 1,
			state: input.key ? "ready" : "awaiting_key",
			migration_note: null,
			observed_status: remote.status,
			observed_at: nowIso(),
		});
	})();
	invalidateUserCache(userId);
	audit(
		actor,
		userId,
		"gateway.bind",
		input.key ? "key_available_admin_confirmed" : "key_removed",
	);
	return publicBinding(userId);
}
/**
 * Manually set, replace, or clear a user's personal model API key (sk-...).
 * Validates the key against New API /v1/models before saving, encrypts it at
 * rest, and bumps the binding version so clients immediately pick up the change.
 */
export async function setManualGatewayKey(
	userId: string,
	actor: string,
	input: { apiKey: string; tokenId?: number | null },
) {
	const existing = bindingFor(userId);
	if (
		db
			.query(
				"SELECT id FROM gateway_operations WHERE user_id=? AND lease_until>?",
			)
			.get(userId, Date.now())
	)
		throw new GatewayError("gateway_operation_in_progress", 409);

	const key = input.apiKey.trim();
	if (!key) {
		updateBinding(userId, {
			key_cipher: null,
			confirmed_by: null,
			confirmed_at: null,
			version: existing.version + 1,
			state: "awaiting_key",
		});
		invalidateUserCache(userId);
		audit(actor, userId, "gateway.key_manual", "key_cleared");
		return publicBinding(userId);
	}

	if (!key.startsWith("sk-") || key.length > 512) {
		throw new GatewayError("invalid_api_key", 400);
	}

	// Verify the key works against New API before saving.
	await modelList(key);

	let nextTokenId = existing.token_id;
	let nextTokenName = existing.token_name;
	let nextObservedStatus = existing.observed_status ?? 1;
	if (input.tokenId !== undefined && input.tokenId !== null) {
		if (!Number.isSafeInteger(input.tokenId) || input.tokenId < 1) {
			throw new GatewayError("invalid_token_id", 400);
		}
		if (gatewayConfigured()) {
			const token = await remoteToken(input.tokenId);
			nextTokenId = token.id;
			nextTokenName = token.name;
			nextObservedStatus = token.status;
		} else {
			nextTokenId = input.tokenId;
		}
	}

	db.transaction(() => {
		if (
			nextTokenId &&
			db
				.query(
					"SELECT user_id FROM gateway_bindings WHERE token_id=? AND user_id<>?",
				)
				.get(nextTokenId, userId)
		) {
			throw new GatewayError("gateway_token_already_linked", 409);
		}
		updateBinding(userId, {
			token_id: nextTokenId,
			token_name: nextTokenName,
			key_cipher: seal(key, userId),
			confirmed_by: actor,
			confirmed_at: nowIso(),
			version: existing.version + 1,
			state: "ready",
			migration_note: null,
			observed_status: nextObservedStatus,
			observed_at: nowIso(),
		});
	})();
	invalidateUserCache(userId);
	audit(actor, userId, "gateway.key_manual", "key_updated");
	return publicBinding(userId);
}

export async function credentials(userId: string) {
	const b = bindingFor(userId);
	if (b.state !== "ready" || !b.key_cipher || !b.confirmed_at)
		return {
			bound: false,
			baseUrl: null,
			apiKey: null,
			...publicBinding(userId),
		};
	if ((b.token_id || b.remote_id) && (await observe(userId)).status !== 1)
		throw new GatewayError("gateway_user_disabled", 409);
	// Both branches carry the same binding state fields so clients never
	// have to special-case the ready shape (state/configured/migrationNote).
	return {
		bound: true,
		baseUrl: modelBase(),
		apiKey: unseal(b.key_cipher, userId),
		...publicBinding(userId),
	};
}
export async function personalModels(userId: string) {
	const cached = modelsCache.get(userId);
	if (cached && Date.now() - cached.at < config.observeTtl) return cached.models;
	const data = await credentials(userId);
	if (!data.bound || !data.apiKey)
		throw new GatewayError("model_key_not_bound", 409);
	const models = await modelList(data.apiKey);
	modelsCache.set(userId, { at: Date.now(), models });
	return models;
}

export async function runOperation(
	id: string,
): Promise<{ operation: Operation; initialPassword?: string }> {
	let op = getOperation(id);
	if (!op) throw new GatewayError("operation_not_found", 404);
	if (["succeeded", "superseded"].includes(op.state)) return { operation: op };
	const claimed = db.transaction(() => {
		if (
			db
				.query(
					"SELECT id FROM gateway_operations WHERE user_id=? AND lease_until>? AND id<>?",
				)
				.get(op!.user_id, Date.now(), id)
		)
			return false;
		return (
			db
				.query(
					"UPDATE gateway_operations SET state='running',attempts=attempts+1,lease_until=?,updated_at=? WHERE id=? AND lease_until<=?",
				)
				.run(Date.now() + config.timeout * 4 + 10000, nowIso(), id, Date.now())
				.changes === 1
		);
	})();
	if (!claimed) return { operation: getOperation(id)! };
	op = getOperation(id)!;
	try {
		const user = findUserById(op.user_id);
		if (!user) throw new GatewayError("local_user_missing", 409);
		let b = bindingFor(user.id);
		if (op.kind === "provision") {
			if (user.status !== "active")
				throw new GatewayError("local_user_disabled", 409);
			if (b.state === "migration_required")
				throw new GatewayError("migration_confirmation_required", 409);
			if (!b.token_id) {
				const tokenName =
					b.token_name ??
					updateBinding(user.id, {
						token_name: `ac_${randomBytes(8).toString("hex")}`,
						state: "provisioning",
					}).token_name!;
				// Idempotent: reuse an already-created key on retry after a lost
				// response, otherwise mint a fresh admin-owned wallet.
				let token = await findToken(tokenName);
				if (!token) {
					if (config.keyInitialQuota > 0) {
						const self = await adminSelf();
						await addToAdminPool(self.id, config.keyInitialQuota);
					}
					token = await createToken(tokenName, config.keyInitialQuota);
				}
				const key = await revealTokenKey(token.id);
				updateBinding(user.id, {
					token_id: token.id,
					token_name: token.name,
					key_cipher: seal(key, user.id),
					confirmed_by: op.actor_id,
					confirmed_at: nowIso(),
					version: bindingFor(user.id).version + 1,
					state: "ready",
					observed_status: token.status,
					observed_at: nowIso(),
					migration_note: null,
				});
				invalidateUserCache(user.id);
			}
			finishOperation(id, "succeeded");
		} else {
			if (b.desired_status !== (op.kind === "enable" ? "active" : "disabled")) {
				finishOperation(id, "superseded");
				return { operation: getOperation(id)! };
			}
			const current = await observe(user.id, true),
				targetStatus = op.kind === "enable" ? 1 : 2;
			if (current.status !== targetStatus) {
				if (current.kind === "token")
					await setTokenStatus(current.id, targetStatus);
				else
					await adminRequest("/api/user/manage", "POST", {
						id: b.remote_id,
						action: op.kind,
					});
				invalidateUserCache(user.id);
				if ((await observe(user.id, true)).status !== targetStatus)
					throw new GatewayError("gateway_status_not_applied", 503, true);
			}
			if (
				op.kind === "enable" &&
				bindingFor(user.id).desired_status === "active"
			) {
				const latestBinding = bindingFor(user.id);
				if (latestBinding.state !== "ready" || !latestBinding.key_cipher)
					throw new GatewayError("model_key_not_bound", 409);
				await modelList(unseal(latestBinding.key_cipher, user.id));
				if (bindingFor(user.id).desired_status === "active")
					setUserStatus(user.id, "active");
			}
			finishOperation(id, "succeeded");
		}
		audit(op.actor_id, op.user_id, `gateway.${op.kind}`, "succeeded", id);
	} catch (e) {
		const error =
			e instanceof GatewayError
				? e
				: new GatewayError("gateway_operation_failed");
		const state =
			error.code === "verification_required"
				? "waiting_verification"
				: error.retryable && op.attempts < 5
					? "retryable_error"
					: "failed";
		finishOperation(id, state, error.code);
		audit(op.actor_id, op.user_id, `gateway.${op.kind}`, state, id);
	}
	return {
		operation: getOperation(id)!,
	};
}
/**
 * Raise a user's key wallet by a new-api quota amount. The admin shared pool is
 * funded first so the double-deduct model never leaves a key backed by less
 * pool than its own remaining balance.
 */
export async function topUpKey(
	userId: string,
	addQuota: number,
	actor: string,
) {
	const b = bindingFor(userId);
	if (!b.token_id) throw new GatewayError("gateway_token_not_linked", 409);
	if (!Number.isSafeInteger(addQuota) || addQuota <= 0)
		throw new GatewayError("invalid_topup_amount", 400);
	const self = await adminSelf();
	await addToAdminPool(self.id, addQuota);
	const token = await topUpToken(b.token_id, addQuota);
	invalidateUserCache(userId);
	updateBinding(userId, {
		observed_status: token.status,
		observed_at: nowIso(),
	});
	audit(actor, userId, "gateway.topup", "succeeded");
	return { tokenId: token.id, quota: token.remain_quota };
}
/**
 * Configure per-user model allow-list on the user's New API token.
 * Passing an empty list disables model restrictions (all gateway models allowed).
 */
export async function updateUserModelLimits(
	userId: string,
	actor: string,
	models: string[],
) {
	const b = bindingFor(userId);
	if (!b.token_id) throw new GatewayError("gateway_token_not_linked", 409);
	const token = await updateTokenModels(b.token_id, models);
	invalidateUserCache(userId);
	updateBinding(userId, {
		version: b.version + 1,
		observed_status: token.status,
		observed_at: nowIso(),
	});
	audit(
		actor,
		userId,
		"gateway.model_limits",
		token.model_limits_enabled ? "restricted" : "unrestricted",
	);
	return {
		tokenId: token.id,
		modelLimitsEnabled: token.model_limits_enabled,
		modelLimits: token.model_limits
			? token.model_limits
					.split(",")
					.map((m) => m.trim())
					.filter(Boolean)
			: [],
	};
}
export async function provision(userId: string, actor: string) {
	bindingFor(userId);
	return runOperation(operationFor(userId, "provision", actor).id);
}
export async function changeStatus(
	userId: string,
	actor: string,
	status: "active" | "disabled",
) {
	const b = bindingFor(userId);
	updateBinding(userId, { desired_status: status });
	if (status === "disabled") disableUserAndRevokeSessions(userId);
	if (!b.token_id && !b.remote_id && b.state === "unprovisioned") {
		if (status === "active" && b.desired_status === "disabled")
			updateBinding(userId, { state: "unprovisioned" });
		setUserStatus(userId, status);
		audit(actor, userId, "user.status", status);
		return { localStatus: status, operation: null };
	}
	const kind = status === "active" ? "enable" : "disable",
		op = operationFor(userId, kind, actor);
	// created_at represents the most recent requested intent, not a retry time.
	db.query(
		"UPDATE gateway_operations SET state='pending',actor_id=?,error_code=NULL,created_at=?,updated_at=? WHERE id=? AND lease_until<=?",
	).run(actor, nowIso(), nowIso(), op.id, Date.now());
	const result = await runOperation(op.id);
	return { localStatus: findUserById(userId)!.status, ...result };
}
export async function retryDueOperations() {
	const due = db
		.query(
			"SELECT id FROM gateway_operations WHERE state IN ('pending','running','retryable_error') AND next_attempt_at<=? AND lease_until<=? ORDER BY created_at LIMIT 5",
		)
		.all(Date.now(), Date.now()) as { id: string }[];
	for (const op of due) await runOperation(op.id);
}
export function startGatewayWorker() {
	const timer = setInterval(() => {
		void retryDueOperations().catch(() =>
			console.error("[gateway] worker database failure"),
		);
	}, 5000);
	timer.unref();
	return timer;
}
export function userOperations(userId: string) {
	return operationsFor(userId);
}
export function microUsd(quota: number) {
	if (!Number.isSafeInteger(quota))
		throw new GatewayError("invalid_gateway_quota");
	const sign = quota < 0 ? -1n : 1n,
		q = BigInt(quota) * sign,
		divisor = BigInt(config.quotaPerUnit);
	const result = Number(sign * ((q * 1000000n + divisor / 2n) / divisor));
	if (!Number.isSafeInteger(result))
		throw new GatewayError("quota_out_of_display_range");
	return result;
}
