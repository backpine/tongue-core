# SDK extensibility for custom rendering logic

SDK consumers want to incorporate their own rendering and processing behavior
into the rendering workflow. The SDK should remain lightweight out of the box,
while allowing consumers to add optional capabilities for their own renderer and
application requirements.

## Requested capabilities

Consumers need access to the composition's layers, scenes, tracks, and their
timing so they can apply custom logic to selected parts of a render. The requested
extension points concern the composition and rendering workflow, rather than
asset management.

Custom behavior should be selective. A consumer may need to process one track or
one layer while the rest of the composition follows its existing rendering
behavior. The resulting output should preserve the composition's intended timing
and synchronization.

This capability should support different custom rendering use cases. Audio
enhancement is one concrete example, rather than the sole purpose of the feature.
Consumers should be able to supply their own processing behavior without requiring
every SDK user to install the dependencies or carry the cost of that processing.

## Example of audio enhancement

An application renders a studio with a voiceover track, background music, and
visual scenes. It wants to upscale or enhance only the voiceover track as part of
producing the final render. The music and visual composition should retain their
existing behavior, and the processed voice should remain synchronized with them.

The desired workflow is one render operation that includes the consumer's chosen
processing and produces the final output. The application should not have to
finish and save a render, separately process its audio, then rebuild and save the
final output again merely to apply that custom behavior.

## Scope

This request describes the capability and consumer experience. API design,
extension mechanisms, processing architecture, and implementation choices are
left open.
