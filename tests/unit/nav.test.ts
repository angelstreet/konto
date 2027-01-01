import { describe, expect, test } from 'vitest';
import {
  allPaths, bottomBarItems, isMorePath, mobileMenu, sidebarGroups, type MobileEntry, type NavChild,
} from '../../frontend/src/lib/nav';

const leaves = (children: NavChild[]) => children.flatMap(c => (c.kind === 'leaf' ? [c] : c.children));
const menuLeaves = (entries: MobileEntry[]) => entries.flatMap(e => (e.kind === 'leaf' ? [e] : leaves(e.children)));
const sidebar = (hideCrypto = false) => sidebarGroups(hideCrypto).flatMap(g => leaves(g.children));
const bar = bottomBarItems.map(i => i.path);

describe.each([false, true])('mobile navigation, hide_crypto=%s', hideCrypto => {
  const menu = menuLeaves(mobileMenu(hideCrypto));
  const reachable = [...bar, ...menu.map(l => l.path)];

  test('every sidebar page is reachable, locked ones still locked', () => {
    expect(sidebar(hideCrypto).map(l => l.path).filter(p => !reachable.includes(p))).toEqual([]);
    for (const leaf of sidebar(hideCrypto).filter(l => l.disabled)) {
      expect(menu.find(l => l.path === leaf.path)?.disabled).toBe(true);
    }
  });

  test('the footer pages and Subscriptions are reachable, and nothing appears twice', () => {
    expect(reachable).toEqual(expect.arrayContaining(['/settings', '/privacy', '/subscriptions']));
    expect(new Set(reachable).size).toBe(reachable.length);
  });

  test('crypto follows the preference', () => {
    expect(reachable.includes('/crypto')).toBe(!hideCrypto);
    expect(sidebar(hideCrypto).some(l => l.path === '/crypto')).toBe(!hideCrypto);
  });
});

test('Subscriptions stays out of the desktop sidebar', () => {
  expect(sidebar().map(l => l.path)).not.toContain('/subscriptions');
});

test('a single-page group is a direct link', () => {
  expect(mobileMenu().find(e => e.labelKey === 'nav_group_fiscal')).toMatchObject({ kind: 'leaf', path: '/fiscal' });
});

test('"Plus" lights up on menu pages and their sub-pages, not on bottom bar pages', () => {
  const menuPaths = mobileMenu().flatMap(e => (e.kind === 'leaf' ? [e.path] : allPaths(e.children)));
  for (const path of [...menuPaths, '/loans/12', '/more', '/outils']) expect(isMorePath(path), path).toBe(true);
  for (const path of bar) expect(isMorePath(path), path).toBe(false);
});
