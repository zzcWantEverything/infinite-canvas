import { BookOpen, Clapperboard, Film, Image as ImageIcon, Images, ListTodo, Maximize2, Video } from "lucide-react";

export const navigationTools = [
    {
        slug: "drama",
        icon: Film,
    },
    {
        slug: "canvas",
        icon: Maximize2,
    },
    {
        slug: "tasks",
        icon: ListTodo,
    },
    {
        slug: "image",
        icon: ImageIcon,
    },
    {
        slug: "video",
        icon: Video,
    },
    {
        slug: "copy",
        icon: Clapperboard,
    },
    {
        slug: "novel",
        icon: BookOpen,
    },
    {
        slug: "assets",
        icon: Images,
    },
] as const;

export type NavigationToolSlug = (typeof navigationTools)[number]["slug"];
