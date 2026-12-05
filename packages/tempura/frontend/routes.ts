/*
 * SPDX-FileCopyrightText: lqvp
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineAsyncComponent } from 'vue';
import type { AsyncComponentLoader } from 'vue';
import type { RouteDef } from '@/lib/nirax.js';
import MkLoading from '@/pages/_loading_.vue';
import MkError from '@/pages/_error_.vue';

const page = (loader: AsyncComponentLoader) => defineAsyncComponent({
	loader: loader,
	loadingComponent: MkLoading,
	errorComponent: MkError,
});

export const tempuraSettingsRoutes = [
	{
		path: '/post-form',
		name: 'post-form',
		component: page(() => import('@tempura/frontend/pages/settings/post-form.vue')),
	},
	{
		path: '/tempura-settings',
		name: 'tempura-settings',
		component: page(() => import('@tempura/frontend/pages/settings/tempura-settings.vue')),
	},
] as const satisfies RouteDef[];

export const tempuraAdminRoutes = [
	{
		path: '/llm-moderation',
		name: 'llmModeration',
		component: page(() => import('@tempura/frontend/pages/admin/llm-moderation.vue')),
	},
	{
		path: '/llm-usage',
		name: 'llmUsage',
		component: page(() => import('@tempura/frontend/pages/admin/llm-usage.vue')),
	},
	{
		path: '/approvals',
		name: 'approvals',
		component: page(() => import('@tempura/frontend/pages/admin/approvals.vue')),
	},
	{
		path: '/tempura-admin',
		name: 'tempura-admin',
		component: page(() => import('@tempura/frontend/pages/admin/tempura-admin.vue')),
	},
	{
		path: '/tempura-contact',
		name: 'tempura-contact',
		component: page(() => import('@tempura/frontend/pages/admin/tempura-contact.vue')),
	},
	{
		path: '/contact-form-categories',
		name: 'contact-form-categories',
		component: page(() => import('@tempura/frontend/pages/admin/contact-form-categories.vue')),
	},
] as const satisfies RouteDef[];

export const tempuraRootRoutes = [
	{
	path: '/about-misskey-tempura',
	component: page(() => import('@tempura/frontend/pages/about-misskey-tempura.vue')),
	hash: 'initialTab',
},
	{
	path: '/tempura-diff',
	component: page(() => import('@tempura/frontend/pages/tempura-changelog.vue')),
},
	{
	// Legacy Compatibility
	path: '/tempura-changelog',
	redirect: '/tempura-diff',
},
	{
	path: '/contact-form',
	component: page(() => import('@tempura/frontend/pages/contact-form.vue')),
},
	{
	path: '/my/follow-requests-history',
	component: page(() => import('@tempura/frontend/pages/follow-requests-history.vue')),
	loginRequired: true,
},
	{
	path: '/my/follow-history',
	component: page(() => import('@tempura/frontend/pages/follow-history.vue')),
	loginRequired: true,
},
	{
	path: '/my/make-private-many',
	component: page(() => import('@tempura/frontend/pages/make-private-many.vue')),
	loginRequired: true,
},
	{
	path: '/taiko',
	component: page(() => import('@tempura/frontend/pages/taiko/index.vue')),
	loginRequired: false,
},
	{
	path: '/reaction-stats',
	component: page(() => import('@tempura/frontend/pages/reaction-stats.vue')),
	loginRequired: true,
},
] as const satisfies RouteDef[];

