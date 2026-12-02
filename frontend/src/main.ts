import { createApp } from 'vue'

import App from './App.vue'
import router from './router'
import { installFieldNotebookApi } from './api/debug-api'
import './styles/global.css'

installFieldNotebookApi()

const app = createApp(App)
app.use(router)
app.mount('#app')
