import { createApp } from 'vue';
import { applyTokens } from '@stars/ui-tokens';
import ReplayModule from './replay/ReplayModule.vue';
import './style.css';
import './ui/ui.css';

applyTokens(document.documentElement);
createApp(ReplayModule, {
  standalone: true,
  onExit: () => window.location.assign('/'),
}).mount('#app');
