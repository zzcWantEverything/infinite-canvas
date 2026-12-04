import { createBrowserRouter, Navigate, Outlet } from "react-router-dom";

import { AnalyticsTracker } from "@/components/layout/analytics-tracker";
import { AuthGuard } from "@/components/layout/auth-guard";
import UserLayout from "@/layouts/user-layout";
import AssetsPage from "@/pages/assets";
import AuthPage from "@/pages/auth";
import CanvasPage from "@/pages/canvas";
import CanvasProjectPage from "@/pages/canvas/project";
import CopyVideoPage from "@/pages/copy";
import DramaDashboardPage from "@/pages/drama";
import DramaEpisodePage from "@/pages/drama/episode";
import DramaProjectPage from "@/pages/drama/project";
import HomePage from "@/pages/home";
import ImagePage from "@/pages/image";
import NotFound from "@/pages/not-found";
import NovelPage from "@/pages/novel";
import ProfilePage from "@/pages/profile";
import TasksPage from "@/pages/tasks";
import VideoPage from "@/pages/video";

export const router = createBrowserRouter([
    {
        path: "/auth",
        element: <AuthPage />,
    },
    {
        element: (
            <AuthGuard>
                <UserLayout>
                    <AnalyticsTracker />
                    <Outlet />
                </UserLayout>
            </AuthGuard>
        ),
        children: [
            { path: "/", element: <HomePage /> },
            { path: "/drama", element: <DramaDashboardPage /> },
            { path: "/drama/:projectId", element: <DramaProjectPage /> },
            { path: "/drama/:projectId/episodes/:episodeId", element: <DramaEpisodePage /> },
            { path: "/image", element: <ImagePage /> },
            { path: "/video", element: <VideoPage /> },
            { path: "/copy", element: <CopyVideoPage /> },
            { path: "/assets", element: <AssetsPage /> },
            { path: "/prompts", element: <Navigate to="/" replace /> },
            { path: "/canvas", element: <CanvasPage /> },
            { path: "/canvas/:id", element: <CanvasProjectPage /> },
            { path: "/tasks", element: <TasksPage /> },
            { path: "/novel", element: <NovelPage /> },
            { path: "/config", element: <Navigate to="/" replace /> },
            { path: "/profile", element: <ProfilePage /> },
        ],
    },
    { path: "*", element: <NotFound /> },
]);
