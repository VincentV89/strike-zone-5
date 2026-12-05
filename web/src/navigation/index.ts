// Public surface of navigation (contract-navigation, domain-entities section 8).
//
// Other features import this unit only through this file: `../navigation/index`. The bare directory
// form fails the import-graph check. A new export is a contract change: update the name lists in
// arguments.test.ts in the same review. The helper block of nav-config.ts, the graph internals, the
// walk trace and the search helpers are not exported here.
//
// findFlankPath(g, from, to, direct, rng, avoid?): the optional sixth argument lists at most
// NAV_CONFIG.MAX_AVOID routes of this graph (for example the bot's previous flank) that the result
// must not repeat; omitted, undefined and an empty list give the same result as before.

export { NAV_CONFIG } from './nav-config';
export { buildNavGraph, isConnected, nearestNode } from './graph';
export type { NavBuildOptions, NavGraph, NavLink, NavNode } from './graph';
export { findPath } from './pathfind';
export type { NavPath } from './pathfind';
export { findFlankPath, sharedLengthFraction } from './flank';
export { nodesHiddenFrom } from './hidden';
