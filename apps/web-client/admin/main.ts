import { createApp } from 'vue';
import ElementPlus from 'element-plus';
import zhCn from 'element-plus/es/locale/lang/zh-cn';
import 'element-plus/dist/index.css';
import GameplayAdmin from '../src/GameplayAdmin.vue';

const app = createApp(GameplayAdmin);
app.use(ElementPlus, { locale: zhCn });
app.mount('#app');
