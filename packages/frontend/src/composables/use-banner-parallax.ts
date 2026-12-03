/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { nextTick, onActivated, onDeactivated, onMounted, onUnmounted } from 'vue';
import type { Ref } from 'vue';
import { getScrollContainer } from '@@/js/scroll.js';

export function useBannerParallax(bannerEl: Readonly<Ref<HTMLElement | null>>) {
	let resizeObserver: ResizeObserver | null = null;

	function calcBannerParallax() {
		if (!bannerEl.value || !CSS.supports('view-timeline-inset', 'auto 100px')) return;
		const elRect = bannerEl.value.getBoundingClientRect();
		const scrollEl = getScrollContainer(bannerEl.value);
		const scrollPosition = scrollEl?.scrollTop ?? window.scrollY;
		const scrollContainerHeight = scrollEl?.clientHeight ?? window.innerHeight;
		const scrollContainerTop = scrollEl?.getBoundingClientRect().top ?? 0;
		const top = scrollPosition + elRect.top - scrollContainerTop;
		const bottom = scrollContainerHeight - top;
		bannerEl.value.style.setProperty('--bannerParallaxInset', `auto ${bottom}px`);
	}

	function initCalcBannerParallax() {
		const scrollEl = bannerEl.value ? getScrollContainer(bannerEl.value) : null;
		if (scrollEl != null && CSS.supports('view-timeline-inset', 'auto 100px')) {
			resizeObserver = new ResizeObserver(() => {
				calcBannerParallax();
			});
			resizeObserver.observe(scrollEl);
		}
	}

	function disposeBannerParallaxResizeObserver() {
		if (resizeObserver) {
			resizeObserver.disconnect();
			resizeObserver = null;
		}
	}

	onMounted(() => {
		nextTick(() => {
			calcBannerParallax();
		});

		initCalcBannerParallax();
	});

	onActivated(() => {
		if (bannerEl.value) {
			calcBannerParallax();
			initCalcBannerParallax();
		}
	});

	onUnmounted(disposeBannerParallaxResizeObserver);
	onDeactivated(disposeBannerParallaxResizeObserver);

	return {
		calcBannerParallax,
	};
}
