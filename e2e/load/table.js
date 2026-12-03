// Load test (E13.1): 10 people at one table with live WebSockets, run before each release.
//
//   bun run e2e:server            (another terminal; or any Arathos with a fresh data folder)
//   k6 run e2e/load/table.js      (BASE_URL, ADMIN_USERNAME, ADMIN_PASSWORD to override)
//
// Setup signs in the admin, creates ten accounts, a campaign with a combat tracker and a
// live session. Each virtual user then signs in, joins with the room code, keeps a live
// connection open and, every second, edits a combat row and reads the dashboard.
import { check, sleep } from "k6";
import http from "k6/http";
import { Counter } from "k6/metrics";
import ws from "k6/ws";

const BASE = __ENV.BASE_URL || "http://localhost:4173";
const PEOPLE = 10;
const acks = new Counter("command_acks_ok");
const failedAcks = new Counter("command_acks_failed");

export const options = {
	vus: PEOPLE,
	duration: __ENV.DURATION || "30s",
	thresholds: {
		http_req_failed: ["rate<0.01"],
		http_req_duration: ["p(95)<500"],
		command_acks_failed: ["count==0"],
		command_acks_ok: ["count>0"],
	},
};

/** Calls the API as an account: its cookies by hand (they're Secure), its id in a header. */
function call(account, method, path, body) {
	const headers = { "content-type": "application/json" };
	if (account.cookie) headers.cookie = account.cookie;
	if (account.id) headers["x-arathos-account"] = account.id;
	const response = http.request(
		method,
		`${BASE}/api${path}`,
		body === undefined ? null : JSON.stringify(body),
		{
			headers,
			jar: null,
		},
	);
	const cookies = (response.headers["Set-Cookie"] || "")
		.split(/,(?=\s*[^;=]+=)/)
		.map((c) => c.split(";")[0].trim())
		.filter((c) => c.includes("="));
	if (cookies.length > 0) {
		const jar = new Map(
			(account.cookie || "")
				.split("; ")
				.filter(Boolean)
				.map((c) => [c.split("=")[0], c]),
		);
		for (const c of cookies) jar.set(c.split("=")[0], c);
		account.cookie = [...jar.values()].join("; ");
	}
	if (response.status >= 400) throw new Error(`${method} ${path}: ${response.status}`);
	return response.status === 204 ? undefined : response.json();
}

function signIn(username, password) {
	const account = {};
	account.id = call(account, "POST", "/auth/sign-in", { username, password }).user.id;
	return account;
}

export function setup() {
	const admin = signIn(__ENV.ADMIN_USERNAME || "admin", __ENV.ADMIN_PASSWORD || "admin-password");
	const suffix = Date.now().toString(36);
	const people = [];
	for (let n = 0; n < PEOPLE; n++) {
		const { token } = call(admin, "POST", "/admin/invites");
		const username = `load${suffix}${n}`;
		const password = `load-password-${n}`;
		const user = call({}, "POST", `/invites/${token}/accept`, { username, password }).user;
		people.push({ username, password, id: user.id });
	}
	const { id: campaignId } = call(admin, "POST", "/campaigns", { name: `Load ${suffix}` });
	for (const person of people)
		call(admin, "POST", `/campaigns/${campaignId}/members`, { userId: person.id });
	const { id: widgetId } = call(admin, "POST", `/campaigns/${campaignId}/widgets`, {
		type: "combat-tracker",
	});
	call(admin, "PATCH", `/campaigns/${campaignId}/widgets/${widgetId}`, { showOnPlayer: true });
	const { code } = call(admin, "POST", `/campaigns/${campaignId}/session`);
	return { people, campaignId, widgetId, code };
}

function uuid() {
	return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
		const r = (Math.random() * 16) | 0;
		return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
	});
}

export default function (table) {
	const person = table.people[(__VU - 1) % table.people.length];
	const account = signIn(person.username, person.password);
	call(account, "POST", "/sessions/join", { code: table.code });
	const url = `${BASE.replace(/^http/, "ws")}/api/ws?as=${account.id}`;
	const target = { campaignId: table.campaignId, widgetId: table.widgetId };
	const pending = new Set();

	const response = ws.connect(url, { headers: { cookie: account.cookie } }, (socket) => {
		let entryId;
		const send = (type, payload) => {
			const id = uuid();
			pending.add(id);
			socket.send(JSON.stringify({ v: 1, kind: "command", id, type, payload }));
			return id;
		};
		let addId;
		socket.on("open", () => {
			socket.send(
				JSON.stringify({ v: 1, kind: "subscribe", topics: [`campaign:${table.campaignId}`] }),
			);
			addId = send("widget.combat_tracker.add", { ...target, name: `VU ${__VU}`, value: "" });
		});
		socket.on("message", (data) => {
			const message = JSON.parse(data);
			if (message.kind !== "ack" || !pending.has(message.id)) return;
			pending.delete(message.id);
			if (message.ok) acks.add(1);
			else failedAcks.add(1);
			if (message.id === addId && message.ok) entryId = message.result.entryId;
		});
		socket.setInterval(() => {
			socket.send(JSON.stringify({ v: 1, kind: "ping" }));
			if (entryId !== undefined) {
				send("widget.combat_tracker.edit", {
					...target,
					entryId,
					field: "value",
					text: String(Math.floor(Math.random() * 20)),
				});
			}
			call(account, "GET", `/campaigns/${table.campaignId}/dashboard`);
		}, 1000);
		socket.setTimeout(() => socket.close(), 10_000);
	});
	check(response, { "live connection opened": (r) => r && r.status === 101 });
	sleep(1);
}
