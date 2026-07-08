import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { ScannerProvider } from './context/ScannerContext'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ScannerProvider>
      <App />
    </ScannerProvider>
  </React.StrictMode>,
)
