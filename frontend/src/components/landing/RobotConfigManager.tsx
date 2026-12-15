import React from "react";
import { useNavigate } from "react-router-dom";
import { useApi } from "@/contexts/ApiContext";
import { useToast } from "@/hooks/use-toast";
import { RobotRecord } from "@/hooks/useRobots";
import { pairError } from "@/lib/armProfiles";
import RobotTile from "./RobotTile";

interface RobotConfigManagerProps {
  records: Record<string, RobotRecord>;
  rightName: string | null;
  selectRight: (name: string | null) => void;
  selectedName: string | null;
  selectedRecord: RobotRecord | null;
  availableNames: string[];
  isLoading: boolean;
  selectRobot: (name: string) => void;
  createRobot: (name: string, side?: "right") => Promise<boolean>;
  deleteRobot: (name: string) => Promise<boolean>;
}

const RobotConfigManager: React.FC<RobotConfigManagerProps> = ({
  records, rightName, selectRight,
  selectedName,
  selectedRecord,
  availableNames,
  isLoading,
  selectRobot,
  createRobot,
  deleteRobot,
}) => {
  const navigate = useNavigate();
  const { baseUrl, fetchWithHeaders } = useApi();
  const { toast } = useToast();

  const dual = rightName !== null;
  const right = rightName ? records[rightName] : null;
  const issue = dual ? pairError(selectedRecord, right) : "";
  const handleConfigure = (name: string) => {
    navigate("/calibration", { state: { robot_name: name } });
  };

  const handleTeleop = async () => {
    if (issue || !selectedRecord) return;
    const robot = selectedRecord;

    try {
      const res = await fetchWithHeaders(`${baseUrl}/move-arm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(right && {
            arm_mode: "dual",
            right_arm: {
              leader_port: right.leader_port, follower_port: right.follower_port,
              leader_config: right.leader_config, follower_config: right.follower_config,
            },
          }),
          leader_port: robot.leader_port,
          follower_port: robot.follower_port,
          leader_config: robot.leader_config,
          follower_config: robot.follower_config,
        }),
      });
      const data = await res.json();
      // The backend returns HTTP 200 with `{ success: false }` for logical
      // failures (arm not connected, already active), so gate on `data.success`
      // — not just `res.ok` — or we'd navigate to an empty teleop screen.
      if (res.ok && data.success) {
        toast({
          title: "Teleoperation Started",
          description: data.message || `Started teleoperation for ${robot.name}.`,
        });
        navigate("/teleoperation", { state: { dual } });
      } else {
        toast({
          title: "Error Starting Teleoperation",
          description: data.message || "Failed to start.",
          variant: "destructive",
        });
      }
    } catch (e) {
      toast({
        title: "Connection Error",
        description: "Could not connect to the backend server.",
        variant: "destructive",
      });
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex gap-1 rounded-lg bg-gray-900 p-1" role="group" aria-label="SO-101 mode">
        {["Single arm", "Dual arm"].map((label, index) => (
          <button type="button" key={label} aria-pressed={dual === (index === 1)}
            className="flex-1 rounded-md py-1.5 text-sm text-gray-400 aria-pressed:bg-gray-700 aria-pressed:text-white"
            onClick={() => selectRight(index === 0 ? null : rightName ?? "")}>{label}</button>
        ))}
      </div>
      <RobotTile
        side={dual ? "Left" : undefined}
        robot={selectedRecord}
        selectedName={selectedName}
        availableNames={availableNames.filter((name) => name !== rightName)}
        isLoading={isLoading}
        onSelect={selectRobot}
        onCreateNew={createRobot}
        onConfigure={handleConfigure}
        onTeleop={handleTeleop}
        onDelete={deleteRobot}
      />
      {dual && (
        <RobotTile
          side="Right"
          pairError={issue}
          robot={right}
          selectedName={right?.name ?? null}
          availableNames={availableNames.filter((name) => name !== selectedName)}
          isLoading={isLoading}
          onSelect={selectRight}
          onCreateNew={(name) => createRobot(name, "right")}
          onConfigure={handleConfigure}
          onTeleop={handleTeleop}
          onDelete={deleteRobot}
        />
      )}
      {issue && <p className="text-xs text-amber-300">{issue}</p>}
    </div>
  );
};

export default RobotConfigManager;
