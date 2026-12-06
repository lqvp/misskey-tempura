/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, it } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';
import MkInput from '@/components/MkInput.vue';

function mountNumberInput(modelValue: number | null, nullableNumber: boolean) {
	const emitted: unknown[] = [];
	const wrapper = defineComponent({
		setup() {
			return () => h(MkInput, {
				modelValue,
				type: 'number',
				nullableNumber,
				'onUpdate:modelValue': (value: unknown) => emitted.push(value),
			});
		},
	});
	const root = document.createElement('div');
	document.body.append(root);
	const app = createApp(wrapper);
	app.mount(root);
	return {
		app,
		root,
		emitted,
		input: root.querySelector('input')!,
	};
}

describe('MkInput number nullableNumber', () => {
	it('nullableNumber では空欄を null として通知する', async () => {
		const mounted = mountNumberInput(0.5, true);
		mounted.input.value = '';
		mounted.input.dispatchEvent(new Event('input'));
		await nextTick();

		expect(mounted.emitted.at(-1)).toBeNull();
		mounted.app.unmount();
		mounted.root.remove();
	});

	it('nullableNumber では入力済みの 0 を保持する', async () => {
		const mounted = mountNumberInput(0.5, true);
		mounted.input.value = '0';
		mounted.input.dispatchEvent(new Event('input'));
		await nextTick();

		expect(mounted.emitted.at(-1)).toBe(0);
		mounted.app.unmount();
		mounted.root.remove();
	});
});
