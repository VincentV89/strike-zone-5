// Public surface of navigation (contract-navigation, domain-entities section 8).
//
// Other features import this unit only through this file: `../navigation/index`. The bare directory
// form fails the import-graph check. A new export is a contract change: update the name lists in
// arguments.test.ts in the same review. The helper block of nav-config.ts, the graph internals, the
// walk trace and the search helpers are not exported here.

export { NAV_CONFIG } from './nav-config';
export { buildNavGraph, isConnected, nearestNode } from './graph';
export type { NavBuildOptions, NavGraph, NavLink, NavNode } from './graph';
export { findPath } from './pathfind';
export type { NavPath } from './pathfind';
export { findFlankPath, sharedLengthFraction } from './flank';
export { nodesHiddenFrom } from './hidden';
