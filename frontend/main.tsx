import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { LiveView } from './pages/LiveView.tsx';
import './styles/index.css';

const path = window.location.pathname;

if (path.startsWith('/live/')) {
  createRoot(document.getElementById('root')!).render(<LiveView />);
} else {
  createRoot(document.getElementById('root')!).render(<App />);
}
