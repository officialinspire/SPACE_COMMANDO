# SPACE COMMANDO weapon sheets

Each transparent 512 × 384 sheet uses the same 2 × 2 layout. Read left to right, then top to bottom: painted profile, compact silhouette, filled ammo or charge glyph, hollow glyph.

| Weapon | In-game reference | Source sheet |
| --- | --- | --- |
| Pistol | Player weapon `pistol` | [pistol.png](source/pistol.png) |
| Assault rifle | Player weapon `rifle` | [rifle.png](source/rifle.png) |
| Shotgun (scattergun) | Player weapon `shotgun` | [shotgun.png](source/shotgun.png) |
| Commando laser | Player weapon `laser` | [laser.png](source/laser.png) |
| CyberCity police carbine | `cybercity-police` · Breach Pulse | [police-carbine.png](source/police-carbine.png) |
| Dark Elf laser | `jungle-dark-elf` · Violet Lance | [dark-elf-laser.png](source/dark-elf-laser.png) |
| Sentry emitter | `robot` · integrated ranged weapon | [sentry-emitter.png](source/sentry-emitter.png) |
| CyberCity shock gauntlet | `cybercity-thug` · Shock Dash | [shock-gauntlet.png](source/shock-gauntlet.png) |

The player sheets are packed into [the Armory and HUD atlas](manifest.json). The enemy sheets were isolated from the shipped enemy art. Their glyphs are reference art and do not add an enemy ammo system. Enemy combat continues to use the existing actor animation sheets.

The Ravel Scout fires an organic throat attack. Breach Infantry, Phase Echo and the jungle dinosaur attack with their bodies. Follow their actor animation sheets for those attacks. The grenade-named audio file plays station explosions and has no associated weapon or pickup. Ship fire is a cinematic effect.
