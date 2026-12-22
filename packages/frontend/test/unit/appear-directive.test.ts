/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test, vi } from 'vitest';
import { appearDirective } from '@/directives/appear.js';

class MockIntersectionObserver {
	public static instances: MockIntersectionObserver[] = [];
	public readonly callback: IntersectionObserverCallback;
	public readonly observed = new Set<Element>();

	constructor(callback: IntersectionObserverCallback) {
		this.callback = callback;
		MockIntersectionObserver.instances.push(this);
	}

	observe(target: Element) {
		this.observed.add(target);
	}

	unobserve(target: Element) {
		this.observed.delete(target);
	}

	disconnect() {
		this.observed.clear();
	}

	trigger(target: Element, isIntersecting = true) {
		this.callback([{ target, isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
	}
}

vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);

function mount(el: HTMLElement, fn: (() => void) | null) {
	((appearDirective as any).mounted)?.call({}, el, { value: fn }, null, null);
}

function update(el: HTMLElement, fn: (() => void) | null) {
	((appearDirective as any).updated)?.call({}, el, { value: fn }, null, null);
}

function unmount(el: HTMLElement) {
	((appearDirective as any).beforeUnmount)?.call({}, el, { value: null }, null, null);
}

describe('appearDirective', () => {
	test('uses one shared observer and unobserves elements', () => {
		MockIntersectionObserver.instances.length = 0;
		const el1 = document.createElement('div');
		const el2 = document.createElement('div');
		const fn1 = vi.fn();
		const fn1Updated = vi.fn();
		const fn2 = vi.fn();

		mount(el1, fn1);
		mount(el2, fn2);
		expect(MockIntersectionObserver.instances).toHaveLength(1);
		const observer = MockIntersectionObserver.instances[0];
		expect(observer.observed.has(el1)).toBe(true);
		expect(observer.observed.has(el2)).toBe(true);

		update(el1, fn1Updated);
		observer.trigger(el1);
		expect(fn1).not.toHaveBeenCalled();
		expect(fn1Updated).toHaveBeenCalledOnce();

		unmount(el1);
		expect(observer.observed.has(el1)).toBe(false);
		observer.trigger(el1);
		observer.trigger(el2);
		expect(fn1Updated).toHaveBeenCalledOnce();
		expect(fn2).toHaveBeenCalledOnce();

		unmount(el2);
	});

	test('does not observe a null binding', () => {
		MockIntersectionObserver.instances.length = 0;
		const el = document.createElement('div');
		mount(el, null);
		expect(MockIntersectionObserver.instances).toHaveLength(0);
	});
});
