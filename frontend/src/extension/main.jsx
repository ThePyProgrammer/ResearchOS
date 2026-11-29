import React from 'react'
import { createRoot } from 'react-dom/client'
import { ThemeProvider } from '../context/ThemeContext'
import App from './App'
import './styles.css'

createRoot(document.getElementById('root')).render(<ThemeProvider><App /></ThemeProvider>)
