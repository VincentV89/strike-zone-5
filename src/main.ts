import './styles.css';
import { installTestHooks } from './debug/testHooks';
import { GameApp } from './game/gameApp';

function showFatal(message: string): void {
  const root = document.getElementById('ui-root') ?? document.body;
  const box = document.createElement('div');
  box.className = 'screen overlay error';
  box.setAttribute('data-testid', 'fatal-error');
  const title = document.createElement('h2');
  title.textContent = 'StrikeZone could not start';
  const text = document.createElement('p');
  text.textContent = message;
  box.append(title, text);
  root.append(box);
}

function boot(): void {
  const canvas = document.getElementById('game-canvas');
  const uiRoot = document.getElementById('ui-root');
  if (!(canvas instanceof HTMLCanvasElement) || !uiRoot) {
    showFatal('Page markup is missing the game canvas.');
    return;
  }
  const params = new URLSearchParams(window.location.search);
  try {
    const app = new GameApp(canvas, uiRoot, { testMode: params.get('test') === '1' });
    installTestHooks(app);
    app.start();
    document.body.dataset.ready = 'true';
  } catch (err) {
    console.error('[boot] failed to start StrikeZone', err);
    showFatal(err instanceof Error ? err.message : String(err));
  }
}

boot();
