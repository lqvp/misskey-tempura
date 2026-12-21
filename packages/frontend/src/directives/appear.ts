/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { throttle } from 'throttle-debounce';
import type { Directive } from 'vue';
import type { Awaitable } from '@/types/misc.js';

type AppearCallback = () => Awaitable<void>;
type CallbackHolder = {
	fn: AppearCallback;
	throttled: () => void;
};

const callbacks = new WeakMap<HTMLElement, CallbackHolder>();
let sharedObserver: IntersectionObserver | null = null;

function getSharedObserver(): IntersectionObserver {
	sharedObserver ??= new IntersectionObserver((entries) => {
		for (const entry of entries) {
			if (entry.isIntersecting) {
				callbacks.get(entry.target as HTMLElement)?.throttled();
			}
		}
	});
	return sharedObserver;
}

function observe(src: HTMLElement, fn: AppearCallback): void {
	const existing = callbacks.get(src);
	if (existing != null) {
		existing.fn = fn;
		return;
	}

	const holder: CallbackHolder = {
		fn,
		throttled: () => {},
	};
	holder.throttled = throttle(500, () => {
		holder.fn();
	});
	callbacks.set(src, holder);
	getSharedObserver().observe(src);
}

function unobserve(src: HTMLElement): void {
	if (!callbacks.has(src)) return;
	callbacks.delete(src);
	sharedObserver?.unobserve(src);
}

export const appearDirective = {
	mounted(src, binding) {
		const fn = binding.value;
		if (fn == null) return;
		observe(src, fn);
	},

	updated(src, binding) {
		const fn = binding.value;
		if (fn == null) {
			unobserve(src);
		} else {
			observe(src, fn);
		}
	},

	beforeUnmount(src) {
		unobserve(src);
	},
} as Directive<HTMLElement, AppearCallback | null | undefined>;
