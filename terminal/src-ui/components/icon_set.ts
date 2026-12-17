import {
  Activity, Anchor, Archive, Atom, BatteryFull, Bell, Bluetooth, Book, Bookmark, Bot, Box, Brain, Briefcase, Bug,
  Calculator, Calendar, Camera, Cast, ChartBar, Cloud, Code, Coffee, Cog, Compass, Cpu, Database, Disc, Download,
  Eye, File, FileCode, FileText, Film, Flag, Flame, FlaskConical, Folder, FolderOpen, Gamepad2, Gem, Gift, GitBranch,
  Globe, Hammer, HardDrive, Hash, Headphones, Heart, House, Image, Inbox, Key, Keyboard, Laptop, Layers, Leaf,
  Lightbulb, Link, Lock, Mail, Map, MapPin, Menu, MessageCircle, Mic, Monitor, Moon, Mouse, Music, Network,
  Package, Palette, Pencil, Phone, Play, Plug, Power, Printer, Puzzle, Radio, Rocket, Save, Search, Send, Server,
  Settings, Share2, Shield, ShoppingCart, Smartphone, SquareChevronRight, SquareTerminal, Star, Sun, Tablet, Tag,
  Target, Terminal, TestTube, Timer, Trash2, Trophy, Tv, Umbrella, Upload, User, Users, Video, Wifi, Wrench, Zap,
  type LucideIcon,
} from 'lucide-react'

// 기본 제공 아이콘. 추가하려면 import 하고 여기에 이름을 넣는다
export const icon_set: Record<string, LucideIcon> = {
  Activity, Anchor, Archive, Atom, BatteryFull, Bell, Bluetooth, Book, Bookmark, Bot, Box, Brain, Briefcase, Bug,
  Calculator, Calendar, Camera, Cast, ChartBar, Cloud, Code, Coffee, Cog, Compass, Cpu, Database, Disc, Download,
  Eye, File, FileCode, FileText, Film, Flag, Flame, FlaskConical, Folder, FolderOpen, Gamepad2, Gem, Gift, GitBranch,
  Globe, Hammer, HardDrive, Hash, Headphones, Heart, House, Image, Inbox, Key, Keyboard, Laptop, Layers, Leaf,
  Lightbulb, Link, Lock, Mail, Map, MapPin, Menu, MessageCircle, Mic, Monitor, Moon, Mouse, Music, Network,
  Package, Palette, Pencil, Phone, Play, Plug, Power, Printer, Puzzle, Radio, Rocket, Save, Search, Send, Server,
  Settings, Share2, Shield, ShoppingCart, Smartphone, SquareChevronRight, SquareTerminal, Star, Sun, Tablet, Tag,
  Target, Terminal, TestTube, Timer, Trash2, Trophy, Tv, Umbrella, Upload, User, Users, Video, Wifi, Wrench, Zap,
}

export const lucide_prefix = 'lucide:'

export function format_icon_name(name: string): string {
  return name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-zA-Z])(\d)/g, '$1 $2')
}
