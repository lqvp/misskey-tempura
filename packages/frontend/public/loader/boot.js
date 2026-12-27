/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/* global CLIENT_ENTRY, CLIENT_MODULE_PRELOADS, LANGS, window, document, navigator, localStorage, URL, URLSearchParams, console */

'use strict';

let isSafeMode = (localStorage.getItem('isSafeMode') === 'true');

if (!isSafeMode) {
	const urlParams = new URLSearchParams(window.location.search);

	if (urlParams.has('safemode') && urlParams.get('safemode') === 'true') {
		localStorage.setItem('isSafeMode', 'true');
		isSafeMode = true;
	}
}

class Systemd {
	constructor(version, cmdline) {
		this.tty_dom = document.querySelector('#tty');
		if (!this.tty_dom) {
			this.tty_dom = document.createElement('div');
			this.tty_dom.id = 'tty';
			document.body.appendChild(this.tty_dom);
		}
		const welcome = document.createElement('div');
		welcome.className = 'tty-line';
		welcome.innerText = `misskey-tempura ${version} running in ${isSafeMode ? 'Safe' : 'Web'} mode. (+mproxy, +metrics, +csp) cmdline: ${cmdline}`;
	//	this.tty_dom.appendChild(welcome);
	}
	async start(id, promise) {
		let state = { state: 'running' };
		let persistentDom = null;
		const started = Date.now();
		const formatRunning = () => {
			const shiftArray = (arr, n) => {
				return arr.slice(n).concat(arr.slice(0, n));
			};
			const elapsed_secs = Math.floor((Date.now() - started) / 1000);
			const stars = shiftArray([' ', '*', '*', '*', ' ', ' '], elapsed_secs % 6);
			const spanStatus = document.createElement('span');
			spanStatus.innerText = stars.join('');
			spanStatus.className = 'tty-status-running';
			const spanMessage = document.createElement('span');
			spanMessage.innerText = `A start job is running for ${id} (${elapsed_secs}s / no limit)`;
			const div = document.createElement('div');
			div.className = 'tty-line';
			div.innerHTML = '[';
			div.appendChild(spanStatus);
			div.innerHTML += '] ';
			div.appendChild(spanMessage);
			return div;
		};
		const formatDone = () => {
			const elapsed_secs = (Date.now() - started) / 1000;
			const spanStatus = document.createElement('span');
			spanStatus.innerText = '  OK  ';
			spanStatus.className = 'tty-status-ok';
			const spanMessage = document.createElement('span');
			spanMessage.innerText = `Finished ${id} in ${elapsed_secs.toFixed(3)}s`;
			const div = document.createElement('div');
			div.className = 'tty-line';
			div.innerHTML = '[';
			div.appendChild(spanStatus);
			div.innerHTML += '] ';
			div.appendChild(spanMessage);
			return div;
		};
		const formatFailed = (message) => {
			const elapsed_secs = (Date.now() - started) / 1000;
			const spanStatus = document.createElement('span');
			spanStatus.innerText = 'FAILED';
			spanStatus.className = 'tty-status-failed';
			const spanMessage = document.createElement('span');
			spanMessage.innerText = `Failed ${id} in ${elapsed_secs.toFixed(3)}s: ${message}`;
			const div = document.createElement('div');
			div.className = 'tty-line';
			div.innerHTML = '[';
			div.appendChild(spanStatus);
			div.innerHTML += '] ';
			div.appendChild(spanMessage);
			return div;
		};
		const render = () => {
			switch (state.state) {
				case 'running':
					if (persistentDom === null) {
						persistentDom = formatRunning();
						this.tty_dom.appendChild(persistentDom);
					} else {
						persistentDom.innerHTML = formatRunning().innerHTML;
					}
					break;
				case 'done':
					if (persistentDom === null) {
						persistentDom = formatDone();
						this.tty_dom.appendChild(persistentDom);
					} else {
						persistentDom.innerHTML = formatDone().innerHTML;
					}
					break;
				case 'failed':
					if (persistentDom === null) {
						persistentDom = formatFailed(state.message);
						this.tty_dom.appendChild(persistentDom);
					} else {
						persistentDom.innerHTML = formatFailed(state.message).innerHTML;
					}
					break;
			}
		};
		render();
		const interval = setInterval(render, 500);
		try {
			let res = await promise;
			state = { state: 'done' };
			return res;
		} catch (e) {
			if (e instanceof Error) {
				state = { state: 'failed', message: e.message };
			} else {
				state = { state: 'failed', message: 'Unknown error' };
			}
			throw e;
		} finally {
			clearInterval(interval);
			render();
		}
	}
	async startSync(id, func) {
		return this.start(id, (async () => {
			return func();
		})());
	}
	emergency_mode(code, details) {
		const divPrev = document.createElement('div');
		divPrev.className = 'tty-line';
		divPrev.innerText = 'Critical error occurred [' + code + '] : ' + details.message ? details.message : details;
		this.tty_dom.appendChild(divPrev);
		const div = document.createElement('div');
		div.className = 'tty-line';
		div.innerHTML = 'You are in emergency mode. After solving the problem, please try <a href="/flush">/flush</a> to reboot.';
		div.innerHTML += ' Other tools: <a href="/cli">/cli</a>, <a href="/bios">/bios</a>';
		this.tty_dom.appendChild(div);
	}
}

// ブロックの中に入れないと、定義した変数がブラウザのグローバルスコープに登録されてしまい邪魔なので
document.addEventListener('DOMContentLoaded', async () => {
	window.onerror = (e) => {
		console.error(e);
		renderError('SOMETHING_HAPPENED', e);
	};
	window.onunhandledrejection = (e) => {
		console.error(e);
		renderError('SOMETHING_HAPPENED_IN_PROMISE', e.reason || e);
	};

	const cmdline = new URLSearchParams(location.search).get('cmdline') || '';
	const cmdlineArray = cmdline.split(',').map(x => x.trim());
	if (cmdlineArray.includes('nosplash')) {
		document.querySelector('#splashIcon').classList.add('hidden');
		document.querySelector('#splashSpinner').classList.add('hidden');
		document.querySelector('#splashText').classList.add('hidden');
	}

	const systemd = new Systemd(VERSION, cmdline);

	if (cmdlineArray.includes('leak')) {
		await systemd.start('Promise Leak Service', new Promise(() => { }));
	}

	let forceError = localStorage.getItem('forceError');
	if (forceError != null) {
		await systemd.startSync('Force Error Service', () => {
			throw new Error('This error is forced by having forceError in local storage.');
		});
	}

	//#region Detect language
	const supportedLangs = LANGS;
	/** @type { string } */
	let lang = localStorage.getItem('lang');
	if (lang == null || !supportedLangs.includes(lang)) {
		lang = 'ja-JP';
		localStorage.setItem('lang', lang);
	}

	// for https://github.com/misskey-dev/misskey/issues/10202
	if (lang == null || lang.toString == null || lang.toString() === 'null') {
		console.error('invalid lang value detected!!!', typeof lang, lang);
		lang = 'ja-JP';
	}

	localStorage.setItem('lang', lang);
	//#endregion

	//#region Script
	const scriptUrl = file => `/vite/${file.replace(/^scripts\//, lang + '/')}`;

	// 言語が確定次第、DOMContentLoaded を待つ間に起動に必要なモジュールを取得しておく
	const files = [];

	if (CLIENT_ENTRY) {
		files.push(CLIENT_ENTRY);
	}

	// Misskeyのバージョン更新直後などこの変数が定義されていない可能性もあるので
	// 存在チェックを入れる（CLIENT_MODULE_PRELOADS が無くても起動自体はできる）
	if (typeof CLIENT_MODULE_PRELOADS !== 'undefined' && Array.isArray(CLIENT_MODULE_PRELOADS)) {
		files.push(...CLIENT_MODULE_PRELOADS);
	}

	for (const file of files) {
		const link = document.createElement('link');
		link.rel = 'modulepreload';
		link.href = scriptUrl(file);
		document.head.appendChild(link);
	}

	async function importAppScript() {
		await systemd.start('Load App Script', import(CLIENT_ENTRY ? scriptUrl(CLIENT_ENTRY) : '/vite/src/_boot_.ts'))
			.catch(async e => {
				console.error(e);
				renderError('APP_IMPORT', e);
			});
	}

	if (cmdlineArray.includes('fail')) {
		await systemd.startSync('Force Error Service', () => {
			throw new Error('This error is forced by having fail in command line.');
		});
	}

	// タイミングによっては、この時点でDOMの構築が済んでいる場合とそうでない場合とがある
	if (document.readyState !== 'loading') {
		systemd.start('import App Script', importAppScript());
	} else {
		window.addEventListener('DOMContentLoaded', () => {
			systemd.start('import App Script', importAppScript());
		});
	}
	//#endregion

	//#region Theme
	if (!isSafeMode) {
		await systemd.startSync('Apply theme', () => {
			const theme = localStorage.getItem('theme');
			if (theme) {
				for (const [k, v] of Object.entries(JSON.parse(theme))) {
					document.documentElement.style.setProperty(`--MI_THEME-${k}`, v.toString());

					// HTMLの theme-color 適用
					if (k === 'htmlThemeColor') {
						for (const tag of document.head.children) {
							if (tag.tagName === 'META' && tag.getAttribute('name') === 'theme-color') {
								tag.setAttribute('content', v);
								break;
							}
						}
					}
				}
			}
		});
	}

	const colorScheme = localStorage.getItem('colorScheme');
	if (colorScheme) {
		document.documentElement.style.setProperty('color-scheme', colorScheme);
	}
	//#endregion

	const fontSize = localStorage.getItem('fontSize');
	if (fontSize) {
		document.documentElement.classList.add('f-' + fontSize);
	}

	const useSystemFont = localStorage.getItem('useSystemFont');
	if (useSystemFont) {
		document.documentElement.classList.add('useSystemFont');
	}

	if (!isSafeMode) {
		const serverExtensionCss = localStorage.getItem('serverExtensionCss');
		if (serverExtensionCss && serverExtensionCss.length > 0) {
			await systemd.startSync('Apply server extension CSS', () => {
				let entries = [];
				try {
					const parsed = JSON.parse(serverExtensionCss);
					if (Array.isArray(parsed)) {
						entries = parsed.filter(entry => entry != null && typeof entry.id === 'string' && typeof entry.source === 'string');
					}
				} catch {
					entries = [{ id: 'legacy', source: serverExtensionCss }];
				}

				for (const entry of entries) {
					const style = document.createElement('style');
					style.dataset.serverExtensionCss = 'true';
					style.dataset.serverExtensionId = entry.id;
					style.textContent = entry.source;
					document.head.appendChild(style);
				}
			});
		}

		const customCss = localStorage.getItem('customCss');
		if (customCss && customCss.length > 0) {
			await systemd.startSync('Apply custom CSS', () => {
				const style = document.createElement('style');
				style.dataset.userCustomCss = 'true';
				style.textContent = customCss;
				document.head.appendChild(style);
			});
		}
	}

	async function addStyle(styleText) {
		await systemd.startSync('Apply custom Style', () => {
			let css = document.createElement('style');
			css.appendChild(document.createTextNode(styleText));
			document.head.appendChild(css);
		});
	}

	async function renderError(code, details) {
	//	systemd.emergency_mode(code, details);
	}
});
