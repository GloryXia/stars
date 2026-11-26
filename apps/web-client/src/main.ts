import { createApp } from 'vue';
import { applyTokens } from '@stars/ui-tokens';
import App from './App.vue';
import './style.css';

applyTokens(document.documentElement);
createApp(App).mount('#app');
