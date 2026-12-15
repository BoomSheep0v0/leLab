import React from "react";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import { cn } from "@/lib/utils";
import Gen3Monitor from "./Gen3Monitor";
import UrdfViewer from "../UrdfViewer";
import Logo from "@/components/Logo";

interface VisualizerPanelProps {
  gen3?: { wrist: boolean };
  monitor?: boolean;
  dual?: boolean;
  onGoBack: () => void;
  className?: string;
  /** Optional content rendered as a column beside the 3D viewer (e.g. a camera panel). */
  rightSlot?: React.ReactNode;
}

const VisualizerPanel: React.FC<VisualizerPanelProps> = ({
  gen3, monitor, dual,
  onGoBack,
  className,
  rightSlot,
}) => {
  return (
    <div
      className={cn(
        "w-full p-2 sm:p-4 space-y-4 lg:space-y-0 lg:space-x-4 flex flex-col lg:flex-row",
        className
      )}
    >
      <div className="bg-gray-900 rounded-lg p-4 flex-1 flex flex-col">
        <div className="flex items-center gap-4 mb-4">
          <Button
            variant="ghost"
            size="icon"
            onClick={onGoBack}
            className="text-gray-400 hover:text-white hover:bg-gray-800 flex-shrink-0"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <Logo iconOnly={true} />
          <div className="w-px h-6 bg-gray-700" />
          <h2 className="text-xl font-medium text-gray-200">{monitor ? "Monitor only" : "Teleoperation"}</h2>
        </div>
        <div className="flex-1 bg-black rounded border border-gray-800 min-h-[50vh] lg:min-h-0">
          {gen3 ? <Gen3Monitor wrist={gen3.wrist} /> : dual ? (
            <div className="grid h-full grid-cols-1 gap-1 xl:grid-cols-2">
              {(["left", "right"] as const).map((side) => (
                <div key={side} className="relative min-h-64 min-w-0 overflow-hidden">
                  <span className="pointer-events-none absolute left-3 top-3 z-10 rounded bg-gray-900/80 px-2 text-sm capitalize">{side} arm</span>
                  <UrdfViewer side={side} />
                </div>
              ))}
            </div>
          ) : <UrdfViewer />}
        </div>
      </div>
      {rightSlot && (
        <div className="lg:w-96 flex flex-col">{rightSlot}</div>
      )}
    </div>
  );
};

export default VisualizerPanel;
