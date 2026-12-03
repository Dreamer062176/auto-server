import {
	createCipheriv,
	createDecipheriv,
	hkdfSync,
	randomBytes,
} from "node:crypto";
import { config } from "./config";

// Domain-separated key derivation; no new-api credentials are used as encryption keys.
const key = Buffer.from(
	hkdfSync("sha256", config.encryptionSecret, "cline-auth", "model-key-v1", 32),
);
export function seal(value: string, userId: string): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	cipher.setAAD(Buffer.from(userId));
	const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
	return [
		"v1",
		iv.toString("base64url"),
		cipher.getAuthTag().toString("base64url"),
		data.toString("base64url"),
	].join(".");
}
export function unseal(value: string, userId: string): string {
	const [version, iv, tag, data] = value.split(".");
	if (version !== "v1" || !iv || !tag || !data)
		throw new Error("Invalid credential ciphertext");
	const cipher = createDecipheriv(
		"aes-256-gcm",
		key,
		Buffer.from(iv, "base64url"),
	);
	cipher.setAAD(Buffer.from(userId));
	cipher.setAuthTag(Buffer.from(tag, "base64url"));
	return Buffer.concat([
		cipher.update(Buffer.from(data, "base64url")),
		cipher.final(),
	]).toString("utf8");
}
