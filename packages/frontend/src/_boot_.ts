/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

if (import.meta.env.DEV) {
	await import('@tabler/icons-webfont/dist/tabler-icons.scss');
} else {
	await import('icons-subsetter/built/tabler-icons-frontend.css');
}

import '@/style.scss';
import { bootstrapClientStorage } from '@/boot/bootstrap-client-storage.js';

const subBootPaths = ['/share', '/auth', '/miauth', '/oauth', '/signup-complete', '/verify-email', '/install-extensions'];

await bootstrapClientStorage();

if (subBootPaths.some(i => window.location.pathname === i || window.location.pathname.startsWith(i + '/'))) {
	const { subBoot } = await import('@/boot/sub-boot.js');
	subBoot();
} else {
	const { mainBoot } = await import('@/boot/main-boot.js');
	mainBoot();
}
