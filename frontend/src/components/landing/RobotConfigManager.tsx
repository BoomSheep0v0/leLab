import React from "react";
import { useNavigate } from "react-router-dom";
import { useApi } from "@/contexts/ApiContext";
import { useToast } from "@/hooks/use-toast";
import { RobotRecord } from "@/hooks/useRobots";
import { pairError } from "@/lib/armProfiles";
import Gen3Panel from "./Gen3Panel";
import { asGen3, confirmMotion, defaultGen3, Gen3Options } from "@/lib/gen3";
import RobotTile from "./RobotTile";

interface RobotConfigManagerProps {
  gen3: Gen3Options | null;
  selectGen3: (value: Gen3Options | null) => void;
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
  gen3, selectGen3, records, rightName, selectRight,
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

  const dual = !gen3 && rightName !== null;
  const right = dual && rightName ? records[rightName] : null;
  const issue = dual ? pairError(selectedRecord, right) : "";
  const handleConfigure = (name: string) => {
    navigate("/calibration", { state: { robot_name: name, leaderOnly: !!gen3 } });
  };

  const handleTeleop = async (monitor = false) => {
    const robot = gen3 ? asGen3(selectedRecord, gen3) : selectedRecord;
    if (issue || !robot) return;
    if (gen3 && !monitor && !confirmMotion(gen3, "Teleoperation")) return;

    try {
      const res = await fetchWithHeaders(`${baseUrl}/move-arm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(gen3 && { arm_mode: "kinova_gen3", gen3: { ...gen3, motion: !monitor } }),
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
        navigate("/teleoperation", { state: { dual, gen3, monitor } });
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
      <div className="flex gap-1 rounded-lg bg-gray-900 p-1" role="group" aria-label="Robot mode">
        {["Single arm", "Dual arm", "Gen3"].map((label, index) => (
          <button type="button" key={label} aria-pressed={index === (gen3 ? 2 : dual ? 1 : 0)}
            className="flex-1 rounded-md py-1.5 text-sm text-gray-400 aria-pressed:bg-gray-700 aria-pressed:text-white"
            onClick={() => {
              selectGen3(index === 2 ? gen3 ?? defaultGen3 : null);
              if (index !== 2) selectRight(index === 0 ? null : rightName ?? "");
            }}>{label}</button>
        ))}
      </div>
      {gen3 ? <Gen3Panel options={gen3} update={selectGen3} profile={selectedRecord}
        names={availableNames} loading={isLoading} select={selectRobot} create={createRobot}
        configure={handleConfigure} start={handleTeleop} /> : (
      <RobotTile
        side={dual ? "Left" : undefined}
        robot={selectedRecord}
        selectedName={selectedName}
        availableNames={availableNames.filter((name) => name !== rightName)}
        isLoading={isLoading}
        onSelect={selectRobot}
        onCreateNew={createRobot}
        onConfigure={handleConfigure}
        onTeleop={() => handleTeleop(false)}
        onDelete={deleteRobot}
      />)}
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
          onTeleop={() => handleTeleop(false)}
          onDelete={deleteRobot}
        />
      )}
      {issue && <p className="text-xs text-amber-300">{issue}</p>}
    </div>
  );
};

export default RobotConfigManager;
