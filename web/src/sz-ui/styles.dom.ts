// Side-effect import of the two stylesheets (BR-SZ-19). Browser-bound and nothing else: the first
// import of index.react.tsx pulls this file in, so no other unit imports a stylesheet and
// web/package.json must not set "sideEffects": false.
import './tokens.css';
import './components.css';
