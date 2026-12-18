import * as React from 'react'
import * as JSX from 'react/jsx-runtime'
import { createRoot } from 'react-dom/client'
import * as sdk from './sdk'
import {
  Plus,
  Minus,
  X,
  Check,
  ChevronLeft,
  ChevronRight,
  Search,
  Trash2,
  Pencil,
  ArrowUpRight,
  ArrowDownRight,
  CalendarDays,
  Wallet,
  Circle,
  CheckCircle2,
  ShoppingBag,
  Coffee,
  Car,
  Utensils,
  Home,
  Gift,
  Layers,
  ArrowRight,
  BookOpen,
  Briefcase,
  ClipboardList,
  MoreHorizontal,
  Filter,
  Clock,
} from 'lucide-react'

const modules = {
  react: React,
  'react/jsx-runtime': JSX,
  '@platform/sdk': sdk,
  'lucide-react': {
    Plus,
    Minus,
    X,
    Check,
    ChevronLeft,
    ChevronRight,
    Search,
    Trash2,
    Pencil,
    ArrowUpRight,
    ArrowDownRight,
    CalendarDays,
    Wallet,
    Circle,
    CheckCircle2,
    ShoppingBag,
    Coffee,
    Car,
    Utensils,
    Home,
    Gift,
    Layers,
    ArrowRight,
    BookOpen,
    Briefcase,
    ClipboardList,
    MoreHorizontal,
    Filter,
    Clock,
  },
}
Object.assign(window, {
  React,
  require: (id: keyof typeof modules) => modules[id],
  mountForma: (Component: React.ComponentType) => {
    const root = createRoot(document.getElementById('root')!, {
      onUncaughtError: (error) => {
        ;(window as any).__reportError(error)
      },
    })
    root.render(<Component />)
  },
})
