import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/space-grotesk/latin-500.css';
import '@fontsource/space-grotesk/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/latin-600.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import './styles.css';
import App from './App';
import OpsConsole from './OpsConsole';
import SpectatorWall from './SpectatorWall';
import { screenFlag } from './game/boothSync';

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');
/** `?screen=spectator` and `?screen=ops` are the booth's other windows; anything else is the game. */
const screen = screenFlag(window.location.search);
createRoot(root).render(
  <StrictMode>{screen === 'spectator' ? <SpectatorWall /> : screen === 'ops' ? <OpsConsole /> : <App />}</StrictMode>,
);
