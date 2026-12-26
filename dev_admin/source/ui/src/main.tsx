import { createRoot } from 'react-dom/client';
import { App } from './App';
import { gameHost } from './bridge';
import './panel.css';

createRoot(document.getElementById('root')!).render(<App host={gameHost()} />);
