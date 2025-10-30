// Background Service Worker (MV3)

const STORAGE_KEYS = {
	token: 'github_token',
	repos: 'github_repos',
	repoCacheAt: 'github_repos_cached_at',
	recents: 'recent_repo_full_names'
};

const CACHE_TTL_MS = 1000 * 60 * 60 * 24; // 24 hours

async function getFromStorage(keys) {
	return new Promise(resolve => chrome.storage.local.get(keys, resolve));
}

async function setInStorage(obj) {
	return new Promise(resolve => chrome.storage.local.set(obj, resolve));
}

async function removeFromStorage(keys) {
	return new Promise(resolve => chrome.storage.local.remove(keys, resolve));
}

async function getToken() {
	const { [STORAGE_KEYS.token]: token } = await getFromStorage([STORAGE_KEYS.token]);
	return token || null;
}

async function setToken(token) {
	await setInStorage({ [STORAGE_KEYS.token]: token });
}

async function clearToken() {
	await removeFromStorage([STORAGE_KEYS.token]);
}

async function fetchAllRepos(token) {
	const perPage = 100;
	let page = 1;
	let repos = [];
	while (true) {
		const url = `https://api.github.com/user/repos?per_page=${perPage}&page=${page}&sort=updated`;
		const res = await fetch(url, {
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: 'application/vnd.github+json',
				'X-GitHub-Api-Version': '2022-11-28'
			}
		});
		if (res.status === 401) throw new Error('unauthorized');
		if (!res.ok) throw new Error('fetch_failed');
		const batch = await res.json();
		repos = repos.concat(batch.map(r => ({
			id: r.id,
			full_name: r.full_name,
			name: r.name,
			owner_login: r.owner?.login,
			private: r.private,
			stargazers_count: r.stargazers_count,
			updated_at: r.updated_at,
			html_url: r.html_url,
			description: r.description || ''
		})));
		if (batch.length < perPage) break;
		page += 1;
		// Avoid hammering
		await new Promise(r => setTimeout(r, 200));
	}
	return repos;
}

async function syncRepos(force = false) {
	const now = Date.now();
	const { [STORAGE_KEYS.repoCacheAt]: cachedAt } = await getFromStorage([STORAGE_KEYS.repoCacheAt]);
	if (!force && cachedAt && now - cachedAt < CACHE_TTL_MS) {
		return; // fresh enough
	}
	const token = await getToken();
	if (!token) return;
	const repos = await fetchAllRepos(token);
	await setInStorage({
		[STORAGE_KEYS.repos]: repos,
		[STORAGE_KEYS.repoCacheAt]: now
	});
}

async function getReposSortedWithRecents() {
	const { [STORAGE_KEYS.repos]: repos = [], [STORAGE_KEYS.recents]: recents = [] } = await getFromStorage([STORAGE_KEYS.repos, STORAGE_KEYS.recents]);
	if (!recents || recents.length === 0) return repos;
	const recentSet = new Set(recents);
	const repoMap = new Map(repos.map(r => [r.full_name, r]));
	const recentRepos = [];
	const otherRepos = [];
	// Build recentRepos in the order they appear in recents (most recent first)
	for (const fullName of recents) {
		const repo = repoMap.get(fullName);
		if (repo) recentRepos.push(repo);
	}
	// Add remaining repos that aren't in recents
	for (const r of repos) {
		if (!recentSet.has(r.full_name)) otherRepos.push(r);
	}
	return recentRepos.concat(otherRepos);
}

async function markRecent(fullName) {
	const { [STORAGE_KEYS.recents]: recents = [] } = await getFromStorage([STORAGE_KEYS.recents]);
	const next = [fullName].concat(recents.filter(r => r !== fullName)).slice(0, 20);
	await setInStorage({ [STORAGE_KEYS.recents]: next });
}

async function openRepoInNewTab(url) {
	await chrome.tabs.create({ url });
}

async function ensureContentInjectedAndToggle() {
	const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
	if (!tab || !tab.id) return;
	try {
		await chrome.scripting.insertCSS({ target: { tabId: tab.id }, files: ['contentStyles.css'] });
		await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['contentScript.js'] });
	} catch (e) {
		// ignore injection errors
	}
	await chrome.tabs.sendMessage(tab.id, { type: 'togglePalette' });
}

chrome.runtime.onInstalled.addListener(() => {
	// initial warm cache (best-effort)
	syncRepos().catch(() => {});
});

chrome.commands.onCommand.addListener((command) => {
	if (command === 'toggle-palette') {
		ensureContentInjectedAndToggle();
	}
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
	(async () => {
		if (message?.type === 'requestTokenStatus') {
			const token = await getToken();
			sendResponse({ hasToken: !!token });
			return;
		}
		if (message?.type === 'saveToken') {
			await setToken(message.token);
			await syncRepos(true);
			sendResponse({ ok: true });
			return;
		}
		if (message?.type === 'clearToken') {
			await clearToken();
			sendResponse({ ok: true });
			return;
		}
		if (message?.type === 'getRepos') {
			await syncRepos(false);
			const repos = await getReposSortedWithRecents();
			sendResponse({ repos });
			return;
		}
		if (message?.type === 'refreshRepos') {
			await syncRepos(true);
			const repos = await getReposSortedWithRecents();
			sendResponse({ repos });
			return;
		}
		if (message?.type === 'openRepo') {
			const { url, full_name } = message;
			if (full_name) await markRecent(full_name);
			await openRepoInNewTab(url);
			sendResponse({ ok: true });
			return;
		}
	})().catch(() => {
		try { sendResponse({ ok: false }); } catch (_) {}
	});
	return true; // async
});
