"use strict";

const fs = require("node:fs");

const MAX_LOG_TAIL_BYTES = 100 * 1024;
const MAX_LOG_TAIL_LINES = 1000;

const PEM_BLOCK_RE =
	/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----[\s\S]{0,16384}?-----END [A-Z0-9 ]{0,40}PRIVATE KEY-----/g;
const PEM_BEGIN_RE = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY-----/;

const URL_CREDS_RE =
	/([a-zA-Z][a-zA-Z0-9+.-]{0,31}:\/\/)[^/\s:@]{1,256}:[^/\s@]{1,256}@/g;

const HEADER_NAMES_COOKIE = "(?:set-cookie|cookie)";
const HEADER_NAMES_OTHER =
	"(?:proxy-authorization|authorization|x-learnharness-desktop|x-api-key|api-key|x-subscription-token)";
const HEADER_NAMES_ALL =
	"(?:proxy-authorization|authorization|x-learnharness-desktop|x-api-key|api-key|x-subscription-token|set-cookie|cookie)";

const HEADER_ESCAPED_JSON_RE = new RegExp(
	`(\\\\"${HEADER_NAMES_ALL}\\\\"\\s{0,8}:\\s{0,8}\\\\")([^\\\\"]{1,4096})(\\\\")`,
	"gi",
);
const HEADER_QUOTED_JSON_RE = new RegExp(
	`((["'])${HEADER_NAMES_ALL}\\2\\s{0,8}:\\s{0,8}(["']))([^"'\\r\\n]{1,4096})\\3`,
	"gi",
);
const HEADER_PLAIN_COOKIE_RE = new RegExp(
	`(^|[\\s,{;])(${HEADER_NAMES_COOKIE}\\s{0,8}:\\s{0,8})([^\\r\\n]{1,4096})`,
	"gi",
);
const HEADER_PLAIN_OTHER_RE = new RegExp(
	`(^|[\\s,{;])(${HEADER_NAMES_OTHER}\\s{0,8}:\\s{0,8})([^\\r\\n,;}"]{1,4096})`,
	"gi",
);

const AUTH_SCHEME_RE =
	/\b(Bearer|Basic)(\s{1,4}|%20)([A-Za-z0-9\-._~+/=]{12,4096})/gi;

const QUERY_PARAM_RE =
	/([?&;\s]|^)(access_token|refresh_token|id_token_hint|id_token|token|api_key|apikey|key|code_verifier|client_secret|secret|password|passwd|x-amz-signature|x-amz-security-token|x-amz-credential|signature|sig)=([^&\s"'\\;,)]{1,4096})/gi;
const QUERY_CODE_STATE_RE =
	/([?&])(code|state)=([^&\s"'\\;,)]{1,4096})/gi;

const ASSIGNMENT_KEY_PATTERN =
	"(?:[A-Za-z][A-Za-z0-9_]{0,60}_(?:API_KEY|TOKEN|SECRET|PASSWORD)|HF_TOKEN|LH_DESKTOP_API_SECRET|LH_CUSTOM_STT_AUTH|LH_GITHUB_SYNC_AUTH|CUSTOM_OPENAI_API_KEY|access_?token|refresh_?token|id_?token|client_?secret|api_?key|code_?verifier|pat|password|passwd)";

const ASSIGN_ESCAPED_JSON_RE = new RegExp(
	`(\\\\"${ASSIGNMENT_KEY_PATTERN}\\\\"\\s{0,8}[:=]\\s{0,8}\\\\")([^\\\\"]{1,4096})(\\\\")`,
	"gi",
);
const ASSIGN_QUOTED_JSON_RE = new RegExp(
	`((["'])${ASSIGNMENT_KEY_PATTERN}\\2\\s{0,8}[:=]\\s{0,8}(["']))([^"'\\r\\n]{1,4096})\\3`,
	"gi",
);
const ASSIGN_UNQUOTED_KEY_QUOTED_VAL_RE = new RegExp(
	`(\\b${ASSIGNMENT_KEY_PATTERN}\\s{0,8}[:=]\\s{0,8}(["']))([^"'\\r\\n]{1,4096})\\2`,
	"gi",
);
const ASSIGN_UNQUOTED_RE = new RegExp(
	`(\\b${ASSIGNMENT_KEY_PATTERN}\\s{0,8}[:=]\\s{0,8})([^\\s"',;}\\r\\n]{8,4096})`,
	"gi",
);

const COPILOT_TID_RE =
	/\btid=[0-9a-fA-F]{8,128}(?:;[A-Za-z0-9_=.:/-]{1,256}){0,32}/g;

const JWT_RE =
	/\beyJ[A-Za-z0-9_-]{4,2000}\.eyJ[A-Za-z0-9_-]{4,2000}\.[A-Za-z0-9_-]{4,2000}\b/g;

const KNOWN_PREFIX_RE =
	/\b(?:github_pat_[A-Za-z0-9_]{12,256}|gh[pousr]_[A-Za-z0-9_]{12,256}|sk-(?:ant|proj|or-v1)-[A-Za-z0-9_-]{12,256}|sk-[A-Za-z0-9_-]{20,256}|tvly-[A-Za-z0-9_-]{12,256}|fc-[A-Za-z0-9_-]{12,256}|hf_[A-Za-z0-9]{12,256}|AIza[A-Za-z0-9_-]{20,128}|gsk_[A-Za-z0-9_-]{12,256}|xai-[A-Za-z0-9_-]{12,256}|fw_[A-Za-z0-9_-]{12,256}|nvapi-[A-Za-z0-9_-]{12,256}|(?:AKIA|ASIA)[0-9A-Z]{16})\b/g;

const HOME_MAC_RE = /(\/Users\/)([^/\s"'\\:;]{1,128})(\/)/g;
const HOME_LINUX_RE = /(\/home\/)([^/\s"'\\:;]{1,128})(\/)/g;
const HOME_WIN_ESCAPED_RE =
	/([A-Za-z]:\\\\Users\\\\)([^\\\s"':;]{1,128})(\\\\)/g;
const HOME_WIN_RE = /([A-Za-z]:\\Users\\)([^\\\s"':;]{1,128})(\\)/g;

const EMAIL_RE =
	/(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){0,10}\.[A-Za-z]{2,24}\b/g;

function redactLine(line) {
	if (!line) return line;
	let out = line;
	out = out.replace(URL_CREDS_RE, "$1[REDACTED]@");
	out = out.replace(HEADER_ESCAPED_JSON_RE, "$1[REDACTED]$3");
	out = out.replace(HEADER_QUOTED_JSON_RE, "$1[REDACTED]$3");
	out = out.replace(HEADER_PLAIN_COOKIE_RE, "$1$2[REDACTED]");
	out = out.replace(HEADER_PLAIN_OTHER_RE, "$1$2[REDACTED]");
	out = out.replace(AUTH_SCHEME_RE, "$1$2[REDACTED]");
	out = out.replace(QUERY_PARAM_RE, "$1$2=[REDACTED]");
	out = out.replace(QUERY_CODE_STATE_RE, "$1$2=[REDACTED]");
	out = out.replace(ASSIGN_ESCAPED_JSON_RE, "$1[REDACTED]$3");
	out = out.replace(ASSIGN_QUOTED_JSON_RE, "$1[REDACTED]$3");
	out = out.replace(ASSIGN_UNQUOTED_KEY_QUOTED_VAL_RE, "$1[REDACTED]$2");
	out = out.replace(ASSIGN_UNQUOTED_RE, "$1[REDACTED]");
	out = out.replace(COPILOT_TID_RE, "tid=[REDACTED]");
	out = out.replace(JWT_RE, "[REDACTED]");
	out = out.replace(KNOWN_PREFIX_RE, "[REDACTED]");
	out = out.replace(HOME_MAC_RE, "$1<USER>$3");
	out = out.replace(HOME_LINUX_RE, "$1<USER>$3");
	out = out.replace(HOME_WIN_ESCAPED_RE, "$1<USER>$3");
	out = out.replace(HOME_WIN_RE, "$1<USER>$3");
	out = out.replace(EMAIL_RE, "[REDACTED_EMAIL]");
	return out;
}

function redactLogText(text, { desktopAPISecret } = {}) {
	if (typeof text !== "string" || text.length === 0) return "";
	let out = text;

	// 1. Exact literal scrub of in-memory desktop API secret.
	if (typeof desktopAPISecret === "string" && desktopAPISecret.length >= 32) {
		out = out.split(desktopAPISecret).join("[REDACTED]");
	}

	// 2. Multi-line PEM / private key blocks, then any truncated BEGIN tail.
	out = out.replace(PEM_BLOCK_RE, "[REDACTED_PRIVATE_KEY]");
	const pemTail = PEM_BEGIN_RE.exec(out);
	if (pemTail) {
		out = out.slice(0, pemTail.index) + "[REDACTED_PRIVATE_KEY]";
	}

	// 3. Line-by-line bounded rules.
	const lines = out.split("\n");
	for (let i = 0; i < lines.length; i++) {
		lines[i] = redactLine(lines[i]);
	}
	return lines.join("\n");
}

async function readRedactedLogTail(
	logFilePath,
	{
		desktopAPISecret,
		maxBytes = MAX_LOG_TAIL_BYTES,
		maxLines = MAX_LOG_TAIL_LINES,
	} = {},
) {
	let handle;
	try {
		handle = await fs.promises.open(logFilePath, "r");
	} catch (error) {
		if (error && error.code === "ENOENT") return { status: "empty" };
		throw error;
	}
	try {
		const stat = await handle.stat();
		if (stat.size <= 0) return { status: "empty" };
		const byteLimit = Math.max(0, maxBytes);
		const start = Math.max(0, stat.size - byteLimit);
		const length = stat.size - start;
		if (length <= 0) return { status: "empty" };
		const buffer = Buffer.allocUnsafe(length);
		const { bytesRead } = await handle.read(buffer, 0, length, start);
		if (bytesRead <= 0) return { status: "empty" };
		let sliced = buffer.subarray(0, bytesRead).toString("utf8");
		if (start > 0) {
			const firstNewline = sliced.indexOf("\n");
			if (firstNewline !== -1) sliced = sliced.slice(firstNewline + 1);
		}
		if (sliced.trim().length === 0) return { status: "empty" };
		const hasTrailingNewline = sliced.endsWith("\n");
		const trimmed = hasTrailingNewline ? sliced.slice(0, -1) : sliced;
		const lines = trimmed.split("\n");
		const capped =
			lines.length > maxLines ? lines.slice(lines.length - maxLines) : lines;
		const finalText = capped.join("\n");
		if (finalText.trim().length === 0) return { status: "empty" };
		return {
			status: "ok",
			text: redactLogText(finalText, { desktopAPISecret }),
		};
	} finally {
		await handle.close();
	}
}

module.exports = {
	redactLogText,
	readRedactedLogTail,
	MAX_LOG_TAIL_BYTES,
	MAX_LOG_TAIL_LINES,
};
