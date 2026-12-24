import { AudioLines, Camera, FileVideo, Image, FileText, FileStack, Shrink, MonitorPlay, type LucideIcon } from "lucide-react";
import type { ComponentType } from "react";
import VideoTool from "./video";
import ImageTool from "./image";
import DocsTool from "./docs";
import PdfTool from "./pdf";
import CompressTool from "./compress";
import RecorderTool from "./recorder";
import ScreenshotTool from "./screenshot";
import AudioTool from "./audio";

export type ToolId = "video" | "image" | "docs" | "pdf" | "compress" | "recorder" | "screenshot" | "audio";

export interface ToolDef {
  id: ToolId; // display text comes from i18n: tools.<id>.name / .summary
  icon: LucideIcon;
  screen: ComponentType;
  standaloneName: string;
}

export const TOOLS: ToolDef[] = [
  { id: "video", icon: FileVideo, screen: VideoTool, standaloneName: "Video Converter" },
  { id: "audio", icon: AudioLines, screen: AudioTool, standaloneName: "Audio Converter & Editor" },
  { id: "image", icon: Image, screen: ImageTool, standaloneName: "Image Converter" },
  { id: "docs", icon: FileText, screen: DocsTool, standaloneName: "Document Converter" },
  { id: "pdf", icon: FileStack, screen: PdfTool, standaloneName: "PDF Toolkit" },
  { id: "compress", icon: Shrink, screen: CompressTool, standaloneName: "Video Compressor" },
  { id: "recorder", icon: MonitorPlay, screen: RecorderTool, standaloneName: "Screen Recorder" },
  { id: "screenshot", icon: Camera, screen: ScreenshotTool, standaloneName: "Screenshot" },
];
