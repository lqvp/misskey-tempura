<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div>
	<span v-if="!available">Loading<MkEllipsis/></span>
	<div v-if="props.provider == 'mcaptcha'">
		<iframe
			v-if="mCaptchaIframeUrl != null"
			ref="mCaptchaIframe"
			:src="mCaptchaIframeUrl"
			style="border: none; max-width: 320px; width: 100%; height: 100%; max-height: 80px;"
		></iframe>
	</div>
	<div v-if="props.provider == 'testcaptcha'" style="background: #eee; border: solid 1px #888; padding: 8px; color: #000; max-width: 320px; display: flex; gap: 10px; align-items: center; box-shadow: 2px 2px 6px #0004; border-radius: 4px;">
		<img src="/client-assets/testcaptcha.png" style="width: 60px; height: 60px; "/>
		<div v-if="testcaptchaPassed">
			<div style="color: green;">Test captcha passed!</div>
		</div>
		<div v-else>
			<div style="font-size: 13px; margin-bottom: 4px;">Type "ai-chan-kawaii" to pass captcha</div>
			<input v-model="testcaptchaInput" data-testid="testcaptcha-input"/>
			<button type="button" data-testid="testcaptcha-submit" @click="testcaptchaSubmit">Submit</button>
		</div>
	</div>
	<div v-else ref="captchaEl"></div>
</div>
</template>

<script lang="ts" setup>
import { ref, useTemplateRef, computed, onMounted, onBeforeUnmount, watch, onUnmounted, nextTick } from 'vue';
import type Reciever_typeReferenceOnly from '@mcaptcha/core-glue';
import { store } from '@/store.js';

// APIs provided by Captcha services
// see: https://docs.hcaptcha.com/configuration/#javascript-api
// see: https://developers.google.com/recaptcha/docs/display?hl=ja
// see: https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/#explicitly-render-the-turnstile-widget
export type Captcha = {
	render(container: string | Node, options: {
		readonly [_ in 'sitekey' | 'theme' | 'type' | 'size' | 'tabindex' | 'callback' | 'expired' | 'expired-callback' | 'error-callback' | 'endpoint']?: unknown;
	}): string;
	remove(id: string): void;
	execute(id: string): void;
	reset(id?: string): void;
	getResponse(id: string): string;
};

export type CaptchaProvider = 'hcaptcha' | 'recaptcha' | 'turnstile' | 'mcaptcha' | 'cap' | 'testcaptcha';

type CapWidgetElement = HTMLElement & {
	reset?: () => void;
};

type CaptchaContainer = {
	readonly [_ in CaptchaProvider]?: Captcha;
};

declare global {
	// Window を拡張してるため、空ではない
	// eslint-disable-next-line @typescript-eslint/no-empty-object-type
	interface Window extends CaptchaContainer {
		CAP_CUSTOM_WASM_URL?: string;
		CAP_CUSTOM_HASHWX_URL?: string;
	}
}

const props = defineProps<{
	provider: CaptchaProvider;
	sitekey: string | null; // null will show error on request
	secretKey?: string | null;
	instanceUrl?: string | null;
	modelValue?: string | null;
}>();

const emit = defineEmits<{
	(ev: 'update:modelValue', v: string | null): void;
}>();

const available = ref(false);

const captchaEl = useTemplateRef('captchaEl');
const captchaWidgetId = ref<string | undefined>(undefined);

let mCaptchaReciever: Reciever_typeReferenceOnly | null = null;
const mCaptchaIframe = useTemplateRef('mCaptchaIframe');
const mCaptchaRemoveState = ref(false);
const mCaptchaIframeUrl = computed(() => {
	if (props.provider === 'mcaptcha' && !mCaptchaRemoveState.value && props.instanceUrl && props.sitekey) {
		const url = new URL('/widget', props.instanceUrl);
		url.searchParams.set('sitekey', props.sitekey);
		return url.toString();
	}
	return null;
});

const testcaptchaInput = ref('');
const testcaptchaPassed = ref(false);
const capWidget = ref<CapWidgetElement | null>(null);

function capUrl(path: string): string | null {
	if (!props.instanceUrl) return null;
	try {
		const instanceUrl = props.instanceUrl.trim();
		const baseUrl = instanceUrl.endsWith('/') ? instanceUrl : `${instanceUrl}/`;
		return new URL(path, baseUrl).toString();
	} catch {
		return null;
	}
}

function setCapAssetUrls() {
	if (props.provider !== 'cap') return;
	const wasmUrl = capUrl('assets/cap_wasm_bg.wasm');
	const hashwxUrl = capUrl('assets/hashwx.wasm');
	if (wasmUrl) window.CAP_CUSTOM_WASM_URL = wasmUrl;
	if (hashwxUrl) window.CAP_CUSTOM_HASHWX_URL = hashwxUrl;
}

setCapAssetUrls();

const variable = computed(() => {
	switch (props.provider) {
		case 'hcaptcha': return 'hcaptcha';
		case 'recaptcha': return 'grecaptcha';
		case 'turnstile': return 'turnstile';
		case 'mcaptcha': return 'mcaptcha';
		case 'cap': return 'cap';
		case 'testcaptcha': return 'testcaptcha';
	}
});

const loaded = props.provider === 'cap'
	? window.customElements.get('cap-widget') != null
	: !!(window as any)[variable.value];

const src = computed(() => {
	switch (props.provider) {
		case 'hcaptcha': return 'https://js.hcaptcha.com/1/api.js?render=explicit&recaptchacompat=off';
		case 'recaptcha': return 'https://www.recaptcha.net/recaptcha/api.js?render=explicit';
		case 'turnstile': return 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
		case 'mcaptcha': return null;
		case 'cap': return capUrl('assets/widget.js');
		case 'testcaptcha': return null;
	}
});

const scriptId = computed(() => `script-${props.provider}`);

const captcha = computed<Captcha>(() => (window as any)[variable.value] ?? {} as unknown as Captcha);

watch(() => [props.instanceUrl, props.sitekey, props.secretKey], async () => {
	// 変更があったときはリフレッシュと再レンダリングをしておかないと、変更後の値で再検証が出来ない
	setCapAssetUrls();
	if (available.value) {
		callback(undefined);
		clearWidget();
		await requestRender();
	}
});

if (loaded || props.provider === 'mcaptcha' || props.provider === 'testcaptcha') {
	available.value = true;
} else if (src.value !== null) {
	(window.document.getElementById(scriptId.value) ?? window.document.head.appendChild(Object.assign(window.document.createElement('script'), {
		async: true,
		id: scriptId.value,
		src: src.value,
	})))
		.addEventListener('load', () => available.value = true);
}

function reset() {
	if (captcha.value.reset && captchaWidgetId.value !== undefined) {
		try {
			captcha.value.reset(captchaWidgetId.value);
		} catch (error: unknown) {
			// ignore
			if (_DEV_) console.warn(error);
		}
	}

	testcaptchaPassed.value = false;
	testcaptchaInput.value = '';
	capWidget.value?.reset?.();

	if (mCaptchaReciever != null) {
		mCaptchaReciever.destroy();
		mCaptchaReciever = null;
	}
}

function remove() {
	if (captcha.value.remove && captchaWidgetId.value) {
		try {
			if (_DEV_) console.log('remove', props.provider, captchaWidgetId.value);
			captcha.value.remove(captchaWidgetId.value);
		} catch (error: unknown) {
			// ignore
			if (_DEV_) console.warn(error);
		}
	}

	if (props.provider === 'mcaptcha') {
		mCaptchaRemoveState.value = true;
	}
}

async function requestRender() {
	if (captcha.value.render && captchaEl.value instanceof Element && props.sitekey) {
		// reCAPTCHAのレンダリング重複判定を回避するため、captchaEl配下に仮のdivを用意する.
		// （同じdivに対して複数回renderを呼び出すとreCAPTCHAはエラーを返すので）
		const elem = window.document.createElement('div');
		captchaEl.value.appendChild(elem);

		captchaWidgetId.value = captcha.value.render(elem, {
			sitekey: props.sitekey,
			theme: store.s.darkMode ? 'dark' : 'light',
			callback: callback,
			'expired-callback': () => callback(undefined),
			'error-callback': () => callback(undefined),
		});
	} else if (props.provider === 'cap' && captchaEl.value instanceof Element && props.instanceUrl && props.sitekey && window.customElements.get('cap-widget') != null) {
		const elem = window.document.createElement('cap-widget') as CapWidgetElement;
		const apiEndpoint = capUrl(`${encodeURIComponent(props.sitekey)}/`);
		if (!apiEndpoint) return;
		elem.setAttribute('data-cap-api-endpoint', apiEndpoint);
		elem.addEventListener('solve', (event) => {
			callback((event as CustomEvent<{ token?: string }>).detail?.token);
		});
		elem.addEventListener('error', () => callback(undefined));
		elem.addEventListener('reset', () => callback(undefined));
		captchaEl.value.appendChild(elem);
		capWidget.value = elem;
	} else if (props.provider === 'mcaptcha' && props.instanceUrl && props.sitekey) {
		const { default: Reciever } = await import('@mcaptcha/core-glue');
		mCaptchaReciever = new Reciever({
			siteKey: {
				key: props.sitekey,
				instanceUrl: new URL(props.instanceUrl),
			},
		}, (token: string) => {
			callback(token);
		});
		mCaptchaReciever.listen();
		mCaptchaRemoveState.value = false;
	} else {
		window.setTimeout(requestRender, 50);
	}
}

function clearWidget() {
	reset();
	remove();

	if (captchaEl.value) {
		// レンダリング先のコンテナの中身を掃除し、フォームが増殖するのを抑止
		captchaEl.value.innerHTML = '';
	}
	capWidget.value = null;
}

function callback(response?: string) {
	emit('update:modelValue', typeof response === 'string' ? response : null);
}

function onReceivedMessage(message: MessageEvent) {
	if (message.data.token) {
		if (props.instanceUrl && new URL(message.origin).host === new URL(props.instanceUrl).host) {
			callback(message.data.token);
		}
	}
}

function testcaptchaSubmit() {
	testcaptchaPassed.value = testcaptchaInput.value === 'ai-chan-kawaii';
	callback(testcaptchaPassed.value ? 'testcaptcha-passed' : undefined);
	if (!testcaptchaPassed.value) testcaptchaInput.value = '';
}

onMounted(() => {
	if (available.value) {
		window.addEventListener('message', onReceivedMessage);
		requestRender();
	} else {
		watch(available, requestRender);
	}
});

onUnmounted(() => {
	window.removeEventListener('message', onReceivedMessage);
});

onBeforeUnmount(() => {
	clearWidget();
});

defineExpose({
	reset,
});

</script>
