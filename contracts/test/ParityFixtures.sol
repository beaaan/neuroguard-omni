// SPDX-License-Identifier: MIT
pragma solidity ^0.8.29;

/// @title ParityFixtures — 10 Real Historical ETHUSDT Test Vectors from PyTorch Fixed-Point Reference
library ParityFixtures {
    struct ParityVector {
        int256[6] xInt;
        uint8 expectedRegime;
        int256[3] expectedLogits;
        int256 expectedRiskScore;
    }

    function getFixtures() internal pure returns (ParityVector[10] memory fixtures) {
        fixtures[0] = ParityVector({
            xInt: [int256(8100000), int256(452710000), int256(491590000), int256(12040000), int256(771060000), int256(1532270000)],
            expectedRegime: 0,
            expectedLogits: [int256(938620), int256(57748), int256(-1097734)],
            expectedRiskScore: int256(-2036354)
        });
        fixtures[1] = ParityVector({
            xInt: [int256(43290000), int256(381280000), int256(269960000), int256(28630000), int256(7652280000), int256(40000)],
            expectedRegime: 0,
            expectedLogits: [int256(-21231), int256(-223223), int256(-997523)],
            expectedRiskScore: int256(-976292)
        });
        fixtures[2] = ParityVector({
            xInt: [int256(11490000), int256(420260000), int256(777870000), int256(11130000), int256(4344530000), int256(90000)],
            expectedRegime: 0,
            expectedLogits: [int256(56992), int256(-109321), int256(-636853)],
            expectedRiskScore: int256(-693845)
        });
        fixtures[3] = ParityVector({
            xInt: [int256(156360000), int256(516800000), int256(1412110000), int256(90470000), int256(10000000000), int256(3510270000)],
            expectedRegime: 1,
            expectedLogits: [int256(-256897), int256(94481), int256(-257434)],
            expectedRiskScore: int256(-537)
        });
        fixtures[4] = ParityVector({
            xInt: [int256(16490000), int256(683910000), int256(1083630000), int256(3890000), int256(4231640000), int256(537150000)],
            expectedRegime: 1,
            expectedLogits: [int256(-352098), int256(177985), int256(-77254)],
            expectedRiskScore: int256(274844)
        });
        fixtures[5] = ParityVector({
            xInt: [int256(79260000), int256(643430000), int256(668790000), int256(13240000), int256(2382160000), int256(297740000)],
            expectedRegime: 1,
            expectedLogits: [int256(-258378), int256(430044), int256(-111421)],
            expectedRiskScore: int256(146957)
        });
        fixtures[6] = ParityVector({
            xInt: [int256(137330000), int256(828350000), int256(1098080000), int256(75420000), int256(10000000000), int256(6139070000)],
            expectedRegime: 2,
            expectedLogits: [int256(-796038), int256(204949), int256(527887)],
            expectedRiskScore: int256(1323925)
        });
        fixtures[7] = ParityVector({
            xInt: [int256(4600000), int256(1112320000), int256(217240000), int256(22050000), int256(3416560000), int256(3317730000)],
            expectedRegime: 2,
            expectedLogits: [int256(-1030375), int256(46391), int256(279766)],
            expectedRiskScore: int256(1310141)
        });
        fixtures[8] = ParityVector({
            xInt: [int256(68930000), int256(1163270000), int256(1305070000), int256(27210000), int256(1385180000), int256(7071070000)],
            expectedRegime: 2,
            expectedLogits: [int256(-1140722), int256(300699), int256(617041)],
            expectedRiskScore: int256(1757763)
        });
        fixtures[9] = ParityVector({
            xInt: [int256(7700000), int256(907170000), int256(37550000), int256(7870000), int256(1320990000), int256(3095300000)],
            expectedRegime: 1,
            expectedLogits: [int256(-494173), int256(111594), int256(-298918)],
            expectedRiskScore: int256(195255)
        });
    }
}
