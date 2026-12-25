/* The engine files in app/ publish their API on window in the page (UMD footer) and through
   module.exports in Node. This tells the type check that those window properties exist.
   Add a line when a type-checked file publishes a new global (see tsconfig.json). */
interface Window {
  WBExamples: unknown;
  WBGrblSim: unknown;
  WBHoming: unknown;
  WBGrblSender: unknown;
  WBFeedCore: unknown;
  WBDesignFix: unknown;
  WBDesignSketches: unknown;
  WBDesignExplain: unknown;
  WBDesignLibrary: unknown;
  WBNextStep: unknown;
  WBViewSharpness: unknown;
  WBUpdateCore: unknown;
  WBProgramInsights: unknown;
  WBProgramCalibration: unknown;
  WBProgramTestPiece: unknown;
  WBProgramMeasure: unknown;
  WBPreflight: unknown;
  WBRunLog: unknown;
  WBQueue: unknown;
  WBSafetyDE: unknown;
  WBTextDE: unknown;
  WBTextTable: unknown;
  WBTextDEPage: unknown;
  WBTextDEDesign: unknown;
  WBTextDESetup: unknown;
  WBTextDEControl: unknown;
  WBTextDEProgram: unknown;
  WBRunScreen: unknown;
  WBMachineSettings: unknown;
  WBImp: unknown;
  WBSim: unknown;
  WBSimVector: unknown;
  WBSimTravel: unknown;
  WBSimNest: unknown;
  WBSimAccuracy: unknown;
  WBSimDistance: unknown;
  WBSimKinematics: unknown;
  WBSimPart: unknown;
  WBSimNotes: unknown;
  WBSimPlan: unknown;
  WBSimModel: unknown;
  WBSimShapes: unknown;
  WBSimPose: unknown;
  WBSimNotice: unknown;
  WBSimClear: unknown;
  WBSimWire: unknown;
  WBSimTrack: unknown;
  WBSimMoves: unknown;
  WBSimResult: unknown;
  WBSimInsight: unknown;
  WBSimScore: unknown;
  WBStep: unknown;
  WBStepOut: unknown;
}
