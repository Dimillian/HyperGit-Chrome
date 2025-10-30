(function() {
	if (window.__hypergit_injected) return;
	window.__hypergit_injected = true;

	let paletteRoot = null;
	let shadow = null;
	let overlay = null;
	let container = null;
	let header = null;
	let headerActions = null;
	let tokenBtn = null;
	let refreshBtn = null;
	let input = null;
	let list = null;
	let visible = false;
	let repos = [];
	let filtered = [];
	let selectedIndex = 0;
	let hasToken = false;
	let showTokenPanel = false;

	function createUI() {
		paletteRoot = document.createElement('div');
		paletteRoot.id = 'hypergit-root';
		shadow = paletteRoot.attachShadow({ mode: 'closed' });

		overlay = document.createElement('div');
		overlay.className = 'hg-overlay';
		overlay.addEventListener('click', (e) => {
			// Close only if clicking on the backdrop, not on the container
			if (e.target === overlay) hide();
		});

		container = document.createElement('div');
		container.className = 'hg-container';

		header = document.createElement('div');
		header.className = 'hg-header';
		const headerTitle = document.createElement('div');
		headerTitle.textContent = 'HyperGit';
		headerTitle.className = 'hg-header-title';
		headerActions = document.createElement('div');
		headerActions.className = 'hg-header-actions';
		tokenBtn = document.createElement('button');
		tokenBtn.className = 'hg-icon-btn';
		tokenBtn.title = 'Token settings';
		tokenBtn.textContent = 'Token';
		tokenBtn.addEventListener('click', () => {
			showTokenPanel = !showTokenPanel;
			render();
		});
		refreshBtn = document.createElement('button');
		refreshBtn.className = 'hg-icon-btn';
		refreshBtn.title = 'Refresh repository list';
		refreshBtn.textContent = '↻';
		refreshBtn.addEventListener('click', async () => {
			refreshBtn.disabled = true;
			refreshBtn.textContent = '...';
			try {
				await refreshData(true);
				selectedIndex = 0;
				render();
			} catch (error) {
				console.error('Failed to refresh repos:', error);
			} finally {
				refreshBtn.disabled = false;
				refreshBtn.textContent = '↻';
			}
		});
		headerActions.appendChild(tokenBtn);
		headerActions.appendChild(refreshBtn);
		header.appendChild(headerTitle);
		header.appendChild(headerActions);

		input = document.createElement('input');
		input.type = 'text';
		input.placeholder = 'Search repositories...';
		input.className = 'hg-input';

		list = document.createElement('div');
		list.className = 'hg-list';

		container.appendChild(header);
		container.appendChild(input);
		container.appendChild(list);
		shadow.appendChild(overlay);
		shadow.appendChild(container);
		document.documentElement.appendChild(paletteRoot);

		input.addEventListener('input', onInput);
		// Listen on both window (capture) and input to reliably intercept keys
		window.addEventListener('keydown', onKeyDown, true);
		input.addEventListener('keydown', onKeyDown, true);

		injectBaseStyles();
	}

	function render() {
		list.innerHTML = '';
		if (refreshBtn) {
			refreshBtn.style.display = hasToken ? 'block' : 'none';
		}

		if (showTokenPanel) {
			const panel = document.createElement('div');
			panel.className = 'hg-token-panel';
			const row = document.createElement('div');
			row.className = 'hg-token-row';
			const tokenInput = document.createElement('input');
			tokenInput.type = 'password';
			tokenInput.placeholder = hasToken ? 'Update token (ghp_...)' : 'Paste token (ghp_...)';
			tokenInput.className = 'hg-input';
			tokenInput.style.margin = '0';
			const saveBtn = document.createElement('button');
			saveBtn.textContent = 'Save';
			saveBtn.className = 'hg-btn';
			saveBtn.addEventListener('click', async () => {
				const token = tokenInput.value.trim();
				if (!token) return;
				await chrome.runtime.sendMessage({ type: 'saveToken', token });
				await refreshData();
				showTokenPanel = false;
				render();
			});
			const clearBtn = document.createElement('button');
			clearBtn.textContent = 'Clear';
			clearBtn.className = 'hg-btn hg-btn-secondary';
			clearBtn.addEventListener('click', async () => {
				await chrome.runtime.sendMessage({ type: 'clearToken' });
				await refreshData();
				showTokenPanel = false;
				render();
			});
			row.appendChild(tokenInput);
			row.appendChild(saveBtn);
			row.appendChild(clearBtn);
			panel.appendChild(row);
			list.appendChild(panel);
		}

		if (!hasToken && !showTokenPanel) {
			const wrap = document.createElement('div');
			wrap.className = 'hg-empty';
			wrap.innerHTML = '<div style="margin-bottom:8px;">Connect GitHub</div>' +
				'<div style="font-size:12px;color:#888;margin-bottom:8px;">Paste a GitHub Personal Access Token (PAT) with repo read access.</div>';
			const tokenInput = document.createElement('input');
			tokenInput.type = 'password';
			tokenInput.placeholder = 'ghp_...';
			tokenInput.className = 'hg-input';
			tokenInput.style.marginTop = '8px';
			const saveBtn = document.createElement('button');
			saveBtn.textContent = 'Save Token';
			saveBtn.className = 'hg-btn';
			saveBtn.addEventListener('click', async () => {
				const token = tokenInput.value.trim();
				if (!token) return;
				await chrome.runtime.sendMessage({ type: 'saveToken', token });
				await refreshData();
				hide();
			});
			wrap.appendChild(tokenInput);
			wrap.appendChild(saveBtn);
			list.appendChild(wrap);
			return;
		}

		if (filtered.length === 0) {
			const empty = document.createElement('div');
			empty.className = 'hg-empty';
			empty.textContent = 'No repositories. Type to search.';
			list.appendChild(empty);
			return;
		}

		filtered.forEach((r, i) => {
			const item = document.createElement('div');
			item.className = 'hg-item' + (i === selectedIndex ? ' selected' : '');
			item.innerHTML = `<div class="hg-item-title">${escapeHtml(r.full_name)}</div>
				<div class="hg-item-desc">${escapeHtml(r.description || '')}</div>`;
			item.addEventListener('mouseenter', () => { selectedIndex = i; render(); });
			item.addEventListener('click', () => {
				selectedIndex = i;
				openSelected();
			});
			list.appendChild(item);
		});
	}

	function escapeHtml(str) {
		return str.replace(/[&<>"]+/g, s => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[s]));
	}

	function onInput() {
		filter();
		selectedIndex = 0;
		render();
	}

	function filter() {
		const q = input.value.trim().toLowerCase();
		if (!q) {
			filtered = repos.slice(0, 50);
			return;
		}
		filtered = repos.filter(r => r.full_name.toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q)).slice(0, 50);
	}

	function isNavKey(key) {
		return key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === 'Escape';
	}

	function onKeyDown(e) {
		if (!visible) return;
		if (!isNavKey(e.key)) return;
		// Prevent page from hijacking navigation keys
		e.preventDefault();
		e.stopPropagation();
		if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
		if (e.key === 'Escape') {
			hide();
			return;
		}
		if (e.key === 'ArrowDown') {
			if (filtered.length) selectedIndex = (selectedIndex + 1) % filtered.length;
			render();
			return;
		}
		if (e.key === 'ArrowUp') {
			if (filtered.length) selectedIndex = (selectedIndex - 1 + filtered.length) % filtered.length;
			render();
			return;
		}
		if (e.key === 'Enter') {
			openSelected();
			return;
		}
	}

	async function openSelected() {
		if (!hasToken) return;
		const sel = filtered[selectedIndex];
		if (!sel) return;
		await chrome.runtime.sendMessage({ type: 'openRepo', url: sel.html_url, full_name: sel.full_name });
		hide();
	}

	async function refreshData(force = false) {
		const status = await chrome.runtime.sendMessage({ type: 'requestTokenStatus' });
		hasToken = !!status?.hasToken;
		if (!hasToken) {
			repos = [];
			filtered = [];
			return;
		}
		const messageType = force ? 'refreshRepos' : 'getRepos';
		const res = await chrome.runtime.sendMessage({ type: messageType });
		repos = res?.repos || [];
		filtered = repos.slice(0, 50);
	}

	function show() {
		visible = true;
		selectedIndex = 0;
		overlay.style.display = 'block';
		container.style.display = 'flex';
		showTokenPanel = false;
		// Prevent page scrolling only
		document.body.style.overflow = 'hidden';
		render();
		input.focus();
	}

	function hide() {
		visible = false;
		overlay.style.display = 'none';
		container.style.display = 'none';
		input.value = '';
		filtered = repos.slice(0, 50);
		// Restore page scrolling
		document.body.style.overflow = '';
	}

	chrome.runtime.onMessage.addListener((msg) => {
		if (msg?.type === 'togglePalette') {
			if (!paletteRoot) createUI();
			refreshData().then(() => { render(); });
			if (visible) hide(); else show();
		}
	});

	function injectBaseStyles() {
		const style = document.createElement('style');
		style.textContent = `
			.hg-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.35); backdrop-filter: saturate(1.2) blur(2px); z-index: 2147483646; display: none; }
			.hg-container, .hg-container * { box-sizing: border-box; }
			.hg-container { position: fixed; top: 6%; left: 50%; transform: translateX(-50%); width: min(800px, 92vw); max-height: 90vh; background: #111; color: #eee; border: 1px solid #333; border-radius: 12px; box-shadow: 0 18px 60px rgba(0,0,0,0.55); z-index: 2147483647; display: none; font-family: ui-sans-serif, -apple-system, Segoe UI, Roboto, sans-serif; overflow: hidden; display: flex; flex-direction: column; }
			.hg-header { display: flex; align-items: center; justify-content: space-between; padding: 10px 14px; color: #aaa; border-bottom: 1px solid #222; flex: 0 0 auto; }
			.hg-header-title { font-weight: 600; }
			.hg-header-actions { display: flex; gap: 8px; }
			.hg-icon-btn { background: #1a1a1a; color: #ddd; border: 1px solid #2a2a2a; border-radius: 8px; padding: 6px 10px; cursor: pointer; }
			.hg-icon-btn:hover { background: #222; }
			.hg-input { width: calc(100% - 24px); margin: 12px; padding: 10px 12px; background: #0b0b0b; color: #eee; border: 1px solid #222; border-radius: 8px; outline: none; flex: 0 0 auto; }
			.hg-list { padding: 8px 6px 10px 6px; overflow: auto; flex: 1 1 auto; min-height: 0; }
			.hg-item { padding: 10px 10px; border-radius: 8px; cursor: pointer; }
			.hg-item:hover { background: #161616; }
			.hg-item.selected { background: #1d1d1d; }
			.hg-item-title { font-size: 14px; color: #eaeaea; }
			.hg-item-desc { font-size: 12px; color: #9aa0a6; margin-top: 4px; }
			.hg-empty { padding: 16px; text-align: center; color: #9aa0a6; }
			.hg-btn { margin-left: 8px; padding: 8px 12px; background: #2d6cdf; color: white; border: none; border-radius: 8px; cursor: pointer; }
			.hg-btn-secondary { background: #2a2a2a; color: #ddd; }
			.hg-token-panel { padding: 10px 10px 2px 10px; }
			.hg-token-row { display: flex; gap: 8px; align-items: center; }
			.hg-token-row .hg-input { flex: 1; }
		`;
		shadow.appendChild(style);
	}
})();
