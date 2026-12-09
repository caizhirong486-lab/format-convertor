// ─────────────────────────────────────────────────────────────
// 入口：挂载 App
// ─────────────────────────────────────────────────────────────
import './styles.css';
import { mountApp } from './App';

const root = document.getElementById('app');
if (root) {
  mountApp(root);
}
